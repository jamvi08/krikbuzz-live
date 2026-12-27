// Package live moves balls from the bowler to every fan.
package live

import (
	"bytes"
	"context"
	"encoding/json"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// Delivery is a ball together with its JSON, so that it is encoded once and not
// once per fan.
type Delivery struct {
	Ball cricket.Ball
	JSON []byte
}

func (d Delivery) MarshalJSON() ([]byte, error) { return d.JSON, nil }

func newDelivery(b cricket.Ball) (Delivery, error) {
	data, err := json.Marshal(b)
	return Delivery{b, data}, err
}

// History is where the match and its older balls are read from: Postgres, or a stand-in for
// tests.
type History interface {
	BallsSince(ctx context.Context, matchID string, seq int) ([]cricket.Ball, error)
	Fixture(ctx context.Context, matchID string) (*store.Fixture, []cricket.Ball, error)
	PastBalls(ctx context.Context, matchID string, loop int) ([]cricket.Ball, error)
}

// DefaultKeep is how many recent balls a feed holds in memory: about 20 minutes.
const DefaultKeep = 500

// Feed is this server's live view of one match: how it is set up, the scoreboard and the
// last few hundred balls. Balls can only be added in the order of their seq. A seq is only
// ever missing where staff took a ball back or changed the match.
type Feed struct {
	ID      string
	Board   *Board
	Fives   *Fives
	Chat    *Tail
	Writing *Tail // commentary and summaries
	history History
	keep    int
	fans    atomic.Int64 // watching here

	syncing sync.Mutex // one read of the database at a time
	form    form

	mu      sync.RWMutex // guards everything below
	fixture *store.Fixture
	state   *cricket.State
	recent  []Delivery
	status  []byte        // what fans are told about the match besides its score
	next    chan struct{} // closed when there is news, which wakes every fan
}

// NewFeed needs a Load before it can be used.
func NewFeed(matchID string, history History, keep int) *Feed {
	return &Feed{
		ID: matchID, Board: newBoard(), Fives: newFives(), history: history, keep: keep,
		Chat: newTail("chat", HistorySize, chatKeep), Writing: newTail("stories", storyKeep, storyKeep),
		next: make(chan struct{}),
	}
}

func (f *Feed) State() *cricket.State {
	f.mu.RLock()
	defer f.mu.RUnlock()
	return f.state
}

// Fixture returns the match as staff have set it up.
func (f *Feed) Fixture() *store.Fixture {
	f.mu.RLock()
	defer f.mu.RUnlock()
	return f.fixture
}

func (f *Feed) Match() *cricket.Match { return &f.Fixture().Match }

// Fans is how many are watching this match on this server.
func (f *Feed) Fans() int { return int(f.fans.Load()) }

// Load reads the match as it is set up now, and rebuilds the scoreboard by replaying the
// balls of its current repeat.
func (f *Feed) Load(ctx context.Context) error {
	f.syncing.Lock()
	defer f.syncing.Unlock()
	return f.load(ctx)
}

// load needs f.syncing to be held.
func (f *Feed) load(ctx context.Context) error {
	for {
		fixture, balls, err := f.history.Fixture(ctx, f.ID)
		if err != nil {
			return err
		}
		if done, err := f.become(fixture, balls); done || err != nil {
			return err
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// become is false if a ball was added while the match was being read. Then it is read again.
func (f *Feed) become(fixture *store.Fixture, balls []cricket.Ball) (bool, error) {
	status, err := json.Marshal(statusOf(fixture))
	if err != nil {
		return false, err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.state != nil && fixture.LastSeq < f.state.Seq {
		return false, nil
	}
	state := cricket.NewLoop(&fixture.Match, 1, 0)
	if len(balls) > 0 {
		state = cricket.NewLoop(&fixture.Match, balls[0].Loop, balls[0].Seq-1)
	}
	oldFixture, oldState, oldRecent := f.fixture, f.state, f.recent
	f.fixture, f.state, f.recent = fixture, state, nil
	for _, b := range balls {
		if err := f.add(b); err != nil {
			f.fixture, f.state, f.recent = oldFixture, oldState, oldRecent
			return false, err
		}
	}
	if f.state.Seq != fixture.LastSeq { // the last thing that happened was not a ball
		later := *f.state
		later.Seq = fixture.LastSeq
		f.state = &later
	}
	if !bytes.Equal(status, f.status) {
		f.status = status
	}
	f.wake()
	return true, nil
}

// Hide tells everyone who is still watching that the match is gone. For one that was deleted.
func (f *Feed) Hide() {
	f.mu.Lock()
	defer f.mu.Unlock()
	gone := *f.fixture
	gone.Shown = false
	f.fixture = &gone
	f.status, _ = json.Marshal(statusOf(&gone))
	f.wake()
}

// Status is what fans are told about a match besides its score.
type Status struct {
	Type    string `json:"type"` // always "status"
	MatchID string `json:"matchId"`
	Phase   string `json:"phase"` // upcoming, live, paused, finished, or off if it is not shown any more
	// StartsAt is null if nobody has said when, or if the match has started.
	StartsAt *string `json:"startsAt"`
	Note     string  `json:"note"`
	Repeats  bool    `json:"repeats"` // a new match starts when this one ends
}

func statusOf(f *store.Fixture) Status {
	s := Status{Type: "status", MatchID: f.ID, Phase: f.Phase, Note: f.Note, Repeats: f.Repeats}
	if f.StartsAt != nil && f.Phase == store.Upcoming {
		at := cricket.Timestamp(*f.StartsAt)
		s.StartsAt = &at
	}
	if !f.Shown {
		s.Phase, s.Note = "off", ""
	}
	return s
}

// Status returns what fans are told about the match besides its score.
func (f *Feed) Status() Status { return statusOf(f.Fixture()) }

// add needs f.mu to be held.
func (f *Feed) add(b cricket.Ball) error {
	state, err := cricket.Apply(&f.fixture.Match, f.state, b)
	if err != nil {
		return err
	}
	d, err := newDelivery(b)
	if err != nil {
		return err
	}
	f.state = state
	f.recent = append(f.recent, d)
	if len(f.recent) > f.keep {
		f.recent = f.recent[1:]
	}
	return nil
}

func (f *Feed) wake() {
	close(f.next)
	f.next = make(chan struct{})
}

// Add takes in a ball. One we already have is ignored; if some are missing before
// it, they are fetched from the database first.
func (f *Feed) Add(ctx context.Context, b cricket.Ball) error {
	if missing, err := f.addNext(b); missing || err != nil {
		return f.Sync(ctx)
	}
	return nil
}

func (f *Feed) addNext(b cricket.Ball) (missing bool, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	switch {
	case b.Seq <= f.state.Seq:
		return false, nil
	case b.Seq > f.state.Seq+1:
		return true, nil
	}
	if err := f.add(b); err != nil {
		return false, err
	}
	f.wake()
	return false, nil
}

// Sync fetches anything we missed from the database.
func (f *Feed) Sync(ctx context.Context) error {
	f.syncing.Lock()
	defer f.syncing.Unlock()
	balls, err := f.history.BallsSince(ctx, f.ID, f.State().Seq)
	if err != nil {
		return err
	}
	for _, b := range balls {
		if missing, err := f.addNext(b); missing || err != nil {
			// Staff changed the match, or we were away for longer than the database replays:
			// start again from the match as it is now.
			return f.load(ctx)
		}
	}
	return nil
}

// News is what has happened since a fan last looked.
type News struct {
	Balls []Delivery
	// Whole is false if memory does not go back that far.
	Whole bool
	// Reset is the last seq at which the scoreboard was changed by something else than a ball.
	Reset  int
	Status []byte
	More   <-chan struct{} // closes when there is more
}

// Look returns everything after seq, all of it from the same moment.
func (f *Feed) Look(seq int) News {
	f.mu.RLock()
	defer f.mu.RUnlock()
	news := News{Whole: true, Reset: f.fixture.ResetSeq, Status: f.status, More: f.next}
	switch {
	case seq >= f.state.Seq:
	case len(f.recent) == 0 || seq < f.recent[0].Ball.Seq-1:
		news.Whole = false
	default:
		news.Balls = f.recent[sort.Search(len(f.recent), func(i int) bool { return f.recent[i].Ball.Seq > seq }):]
	}
	return news
}

// Since returns the balls after seq from memory, or from the database if they are older.
func (f *Feed) Since(ctx context.Context, seq int) ([]Delivery, error) {
	news := f.Look(seq)
	if news.Whole {
		return news.Balls, nil
	}
	stored, err := f.history.BallsSince(ctx, f.ID, seq)
	if err != nil {
		return nil, err
	}
	balls := make([]Delivery, len(stored))
	for i, b := range stored {
		if balls[i], err = newDelivery(b); err != nil {
			return nil, err
		}
	}
	return balls, nil
}

// Snapshot returns the match, its scoreboard and the last few balls, from the same moment.
func (f *Feed) Snapshot(count int) Snapshot {
	f.mu.RLock()
	defer f.mu.RUnlock()
	recent := f.recent[max(0, len(f.recent)-count):]
	if recent == nil {
		recent = []Delivery{}
	}
	return Snapshot{"snapshot", &f.fixture.Match, f.state, recent}
}

type Snapshot struct {
	Type   string         `json:"type"`
	Match  *cricket.Match `json:"match"`
	State  *cricket.State `json:"state"`
	Recent []Delivery     `json:"recent"`
}
