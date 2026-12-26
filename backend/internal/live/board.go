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

// Board is the top of the leaderboard, ready to send. It is read from the database
// once per over on each server, however many fans are watching.
type Board struct {
	mu      sync.Mutex
	message []byte // nil until it has been read for the first time
	version int
	next    chan struct{} // closed when there is a newer version
}

func newBoard() *Board { return &Board{next: make(chan struct{})} }

// Latest returns the newest message, its version, and a channel that closes when there
// is another.
func (b *Board) Latest() (message []byte, version int, more <-chan struct{}) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.message, b.version, b.next
}

// Follow keeps the board up to date until ctx ends. Points are saved in the same step as
// the last ball of an over, so that ball is the signal to read the totals again. Every
// server gets every ball, so no other message between servers is needed.
func (b *Board) Follow(ctx context.Context, feed *Feed, totals Totals) {
	var shown cricket.OverID
	for ctx.Err() == nil {
		_, more, _ := feed.After(feed.State().Seq) // before reading the state, to miss nothing
		if over := feed.State().LastOver(); over != shown {
			if err := b.refresh(ctx, feed.Match.ID, totals); err != nil {
				if ctx.Err() == nil {
					slog.Error("leaderboard not updated, trying again", "match", feed.Match.ID, "err", err)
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
	message, err := json.Marshal(leaderboard{"leaderboard", matchID, top})
	if err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if bytes.Equal(message, b.message) {
		return nil
	}
	b.message = message
	b.version++
	close(b.next)
	b.next = make(chan struct{})
	return nil
}

type leaderboard struct {
	Type    string           `json:"type"`
	MatchID string           `json:"matchId"`
	Top     []store.Standing `json:"leaderboard"`
}
