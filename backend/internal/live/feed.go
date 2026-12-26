// Package live moves balls from the bowler to every fan.
package live

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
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

// History is where older balls are read from: Postgres, or a stand-in for tests.
type History interface {
	BallsSince(ctx context.Context, matchID string, seq int) ([]cricket.Ball, error)
	CurrentLoop(ctx context.Context, matchID string) ([]cricket.Ball, error)
}

// DefaultKeep is how many recent balls a feed holds in memory: about 20 minutes.
const DefaultKeep = 500

// Feed is this server's live view of one match: the scoreboard and the last few
// hundred balls. Balls can only be added in seq order with nothing missing.
type Feed struct {
	Match   *cricket.Match
	Board   *Board
	Chat    *Tail
	Writing *Tail // commentary and summaries
	history History
	keep    int

	syncing sync.Mutex // one gap fill at a time

	mu     sync.RWMutex // guards everything below
	state  *cricket.State
	recent []Delivery
	next   chan struct{} // closed when the next ball arrives, which wakes every fan
}

func NewFeed(m *cricket.Match, history History, keep int) *Feed {
	return &Feed{
		Match: m, Board: newBoard(), history: history, keep: keep,
		Chat: newTail("chat", HistorySize, chatKeep), Writing: newTail("stories", storyKeep, storyKeep),
		state: cricket.NewLoop(m, 1, 0), next: make(chan struct{}),
	}
}

func (f *Feed) State() *cricket.State {
	f.mu.RLock()
	defer f.mu.RUnlock()
	return f.state
}

// Load rebuilds the scoreboard by replaying the stored balls of the current match.
func (f *Feed) Load(ctx context.Context) error {
	balls, err := f.history.CurrentLoop(ctx, f.Match.ID)
	if err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.recent = nil
	f.state = cricket.NewLoop(f.Match, 1, 0)
	if len(balls) > 0 {
		f.state = cricket.NewLoop(f.Match, balls[0].Loop, balls[0].Seq-1)
	}
	for _, b := range balls {
		if err := f.add(b); err != nil {
			return err
		}
	}
	f.wake()
	return nil
}

// add needs f.mu to be held.
func (f *Feed) add(b cricket.Ball) error {
	state, err := cricket.Apply(f.Match, f.state, b)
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
	missing, err := f.addNext(b)
	if missing {
		return f.Sync(ctx)
	}
	return err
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
	balls, err := f.history.BallsSince(ctx, f.Match.ID, f.State().Seq)
	if err != nil {
		return err
	}
	for _, b := range balls {
		missing, err := f.addNext(b)
		if err != nil {
			return err
		}
		if missing {
			// Away for longer than the database replays: start again from the current match.
			return f.Load(ctx)
		}
	}
	return nil
}

// After returns the balls in memory that come after seq, and a channel that closes
// when there are more. ok is false if memory does not go back that far.
func (f *Feed) After(seq int) (balls []Delivery, more <-chan struct{}, ok bool) {
	f.mu.RLock()
	defer f.mu.RUnlock()
	if seq >= f.state.Seq {
		return nil, f.next, true
	}
	if len(f.recent) == 0 || seq < f.recent[0].Ball.Seq-1 {
		return nil, f.next, false
	}
	return f.recent[seq+1-f.recent[0].Ball.Seq:], f.next, true
}

// Since returns the balls after seq from memory, or from the database if they are older.
func (f *Feed) Since(ctx context.Context, seq int) ([]Delivery, error) {
	balls, _, ok := f.After(seq)
	if ok {
		return balls, nil
	}
	stored, err := f.history.BallsSince(ctx, f.Match.ID, seq)
	if err != nil {
		return nil, err
	}
	if len(stored) == 0 {
		return nil, fmt.Errorf("match %s has no stored balls after %d", f.Match.ID, seq)
	}
	balls = make([]Delivery, len(stored))
	for i, b := range stored {
		if balls[i], err = newDelivery(b); err != nil {
			return nil, err
		}
	}
	return balls, nil
}

// Snapshot returns the scoreboard and the last few balls, from the same moment.
func (f *Feed) Snapshot(count int) (*cricket.State, []Delivery) {
	f.mu.RLock()
	defer f.mu.RUnlock()
	recent := f.recent[max(0, len(f.recent)-count):]
	if recent == nil {
		recent = []Delivery{}
	}
	return f.state, recent
}
