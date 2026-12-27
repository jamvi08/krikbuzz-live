package live

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// How often to look for new fives while no ball is bowled. Those saved on this server show at once.
const fivesCheck = 5 * time.Second

// FiveTotals is where the fives are kept: Postgres in real life.
type FiveTotals interface {
	FiveTable(ctx context.Context, matchID string, loop int, w cricket.Worth, limit int) ([]store.FiveStanding, []store.Level, error)
	BestFive(ctx context.Context, matchID string, loop int) (*store.FiveWinner, error)
}

// Fives is the table of everybody who plays My Five in the match that is on. It is read from
// the database once per ball on each server, however many fans are watching.
type Fives struct {
	Sign
	news chan struct{}

	table  sync.Mutex // guards the rest
	loop   int
	levels []store.Level
}

func newFives() *Fives {
	return &Fives{Sign: Sign{next: make(chan struct{})}, news: make(chan struct{}, 1)}
}

// Nudge says that somebody has picked a five. It never waits.
func (f *Fives) Nudge() {
	select {
	case f.news <- struct{}{}:
	default: // it is about to look anyway
	}
}

// Place is where some points put a fan at the moment, and among how many. The rank is 0 if the
// match is not the one that is on.
func (f *Fives) Place(loop int, points float64) (rank, of int) {
	f.table.Lock()
	defer f.table.Unlock()
	if loop != f.loop {
		return 0, 0
	}
	rank = 1
	for _, level := range f.levels {
		of += level.Count
		if level.Points > points {
			rank += level.Count
		}
	}
	return rank, max(rank, of) // theirs may be too new to be counted
}

type fiveTable struct {
	Type    string               `json:"type"` // always "fives"
	MatchID string               `json:"matchId"`
	Loop    int                  `json:"loop"`
	Count   int                  `json:"count"`
	Top     []store.FiveStanding `json:"top"`
	// Last won the match before this one.
	Last *store.FiveWinner `json:"last"`
}

// Follow keeps the table up to date until ctx ends. Every server gets every ball, and works out
// from its own scoreboard what the players have earned.
func (f *Fives) Follow(ctx context.Context, feed *Feed, totals FiveTotals) {
	check := time.NewTicker(fivesCheck)
	defer check.Stop()
	var last *store.FiveWinner
	asked := 0 // the match for which last was read
	for ctx.Err() == nil {
		more := feed.Look(feed.State().Seq).More // before reading the state, to miss nothing
		now := feed.Snapshot(0)
		err := func() (err error) {
			if loop := now.State.Loop; asked != loop {
				if last, err = totals.BestFive(ctx, feed.ID, loop-1); err != nil {
					return err
				}
				asked = loop
			}
			top, levels, err := totals.FiveTable(ctx, feed.ID, now.State.Loop, now.State.Worth(now.Match), boardSize)
			if err != nil {
				return err
			}
			count := 0
			for _, level := range levels {
				count += level.Count
			}
			f.table.Lock()
			f.loop, f.levels = now.State.Loop, levels
			f.table.Unlock()
			return f.show(fiveTable{"fives", feed.ID, now.State.Loop, count, top, last})
		}()
		if err != nil {
			if ctx.Err() == nil {
				slog.Error("table of fives not updated, trying again", "match", feed.ID, "err", err)
			}
			select {
			case <-time.After(time.Second):
			case <-ctx.Done():
			}
			continue
		}
		select {
		case <-more:
		case <-f.news:
		case <-check.C:
		case <-ctx.Done():
		}
	}
}

// Form is how the players have done in the last few times that the match was played.
type Form struct {
	Matches int            `json:"matches"` // 0 if this is the first
	Points  map[string]int `json:"points"`  // on average
}

type form struct {
	mu   sync.Mutex
	loop int
	form Form
}

// Form is worked out once for every repeat.
func (f *Feed) Form(ctx context.Context) (Form, error) {
	f.form.mu.Lock()
	defer f.form.mu.Unlock()
	now := f.Snapshot(0)
	if f.form.loop == now.State.Loop {
		return f.form.form, nil
	}
	balls, err := f.history.PastBalls(ctx, f.ID, now.State.Loop)
	if err != nil {
		return Form{}, err
	}
	form := Form{Points: map[string]int{}}
	for len(balls) > 0 {
		end := 1
		for end < len(balls) && balls[end].Loop == balls[0].Loop {
			end++
		}
		// One that was played by other teams than now does not count.
		if points, err := cricket.PointsAfter(now.Match, balls[:end]); err == nil {
			form.Matches++
			for name, n := range points {
				form.Points[name] += n
			}
		}
		balls = balls[end:]
	}
	for name, sum := range form.Points {
		form.Points[name] = (sum + form.Matches/2) / form.Matches
	}
	f.form.loop, f.form.form = now.State.Loop, form
	return form, nil
}
