package live

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"sync"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const boardSize = 10

// Totals is where the points are added up: Postgres in real life.
type Totals interface {
	Standings(ctx context.Context, matchID string, limit int) ([]store.Standing, error)
}

// Sign is a message of which only the newest counts, ready to send to every fan.
type Sign struct {
	mu      sync.Mutex
	message []byte // nil until there is one
	version int
	next    chan struct{} // closed when there is a newer version
}

// Latest returns the newest message, its version, and a channel that closes when there
// is another.
func (s *Sign) Latest() (message []byte, version int, more <-chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.message, s.version, s.next
}

func (s *Sign) show(what any) error {
	message, err := json.Marshal(what)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if bytes.Equal(message, s.message) {
		return nil
	}
	s.message = message
	s.version++
	close(s.next)
	s.next = make(chan struct{})
	return nil
}

// Board is the top of the leaderboard. It is read from the database once per over on each
// server, however many fans are watching.
type Board struct{ Sign }

func newBoard() *Board { return &Board{Sign{next: make(chan struct{})}} }

// Follow keeps the board up to date until ctx ends. Points are saved in the same step as
// the last ball of an over, so that ball is the signal to read the totals again. Every
// server gets every ball, so no other message between servers is needed.
func (b *Board) Follow(ctx context.Context, feed *Feed, totals Totals) {
	var shown cricket.OverID
	for ctx.Err() == nil {
		more := feed.Look(feed.State().Seq).More // before reading the state, to miss nothing
		if over := feed.State().LastOver(); over != shown {
			if err := b.refresh(ctx, feed.ID, totals); err != nil {
				if ctx.Err() == nil {
					slog.Error("leaderboard not updated, trying again", "match", feed.ID, "err", err)
				}
				select {
				case <-time.After(time.Second):
				case <-ctx.Done():
				}
				continue
			}
			shown = over
		}
		select {
		case <-more:
		case <-ctx.Done():
		}
	}
}

func (b *Board) refresh(ctx context.Context, matchID string, totals Totals) error {
	top, err := totals.Standings(ctx, matchID, boardSize)
	if err != nil {
		return err
	}
	return b.show(leaderboard{"leaderboard", matchID, top})
}

type leaderboard struct {
	Type    string           `json:"type"`
	MatchID string           `json:"matchId"`
	Top     []store.Standing `json:"leaderboard"`
}
