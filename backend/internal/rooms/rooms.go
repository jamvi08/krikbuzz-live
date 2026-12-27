// Package rooms keeps a room open for every match: everything that has to run on this server
// for fans to follow it. Staff add, change and remove matches in the database, on any server,
// and the rooms of all servers follow.
package rooms

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/alerts"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cards"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// Room is one match on this server.
type Room struct {
	Feed   *live.Feed
	Runner *live.Runner
	Alerts *alerts.Alerts // nil without a key for them
	Cards  *cards.Sender  // nil without a key for Apple
	// Work is everything that runs for as long as the room is open.
	Work []func(context.Context)

	stop context.CancelFunc
}

type Rooms struct {
	// Build furnishes the room for a match whose feed has been loaded.
	Build   func(*live.Feed) (*Room, error)
	History live.History
	Keep    int
	Store   *store.Store
	Every   time.Duration // how often to look for changes that nobody told us about

	news    chan struct{}
	working sync.WaitGroup // everything that runs in any room

	following sync.Mutex // one look at the database at a time

	mu    sync.RWMutex // guards everything below
	ctx   context.Context
	open  map[string]*Room
	order []string // the demo first and then the oldest first
}

// Open opens a room for every match there is. ctx is for this call only: the rooms stay open
// until the end of Run.
func (r *Rooms) Open(ctx context.Context) error {
	r.news, r.open = make(chan struct{}, 1), map[string]*Room{}
	err := r.Follow(ctx)
	if err != nil && len(r.open) > 0 {
		slog.Error("some matches cannot be opened, trying again", "err", err)
		err = nil // one that is broken must not keep the others from being played
	}
	return err
}

// Room returns the room for a match, or nil if there is none.
func (r *Rooms) Room(matchID string) *Room {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.open[matchID]
}

// All returns every room, the demo first and then the oldest first.
func (r *Rooms) All() []*Room {
	r.mu.RLock()
	defer r.mu.RUnlock()
	list := make([]*Room, 0, len(r.order))
	for _, id := range r.order {
		list = append(list, r.open[id])
	}
	return list
}

// Feed returns the feed of a match, or nil if there is none.
func (r *Rooms) Feed(matchID string) *live.Feed {
	if room := r.Room(matchID); room != nil {
		return room.Feed
	}
	return nil
}

func (r *Rooms) Feeds() (feeds []*live.Feed) {
	for _, room := range r.All() {
		feeds = append(feeds, room.Feed)
	}
	return feeds
}

// Changed says that there is news in the database. It never waits.
func (r *Rooms) Changed() {
	select {
	case r.news <- struct{}{}:
	default: // it is about to look anyway
	}
}

// Run keeps the rooms in step with the database until ctx ends, and then closes them. A
// message from another server can get lost with Redis, so it also looks by itself.
func (r *Rooms) Run(ctx context.Context) {
	r.mu.Lock()
	r.ctx = ctx
	for _, room := range r.open {
		r.start(ctx, room)
	}
	r.mu.Unlock()
	check := time.NewTicker(r.Every)
	defer check.Stop()
	for ctx.Err() == nil {
		select {
		case <-r.news:
		case <-check.C:
		case <-ctx.Done():
			continue
		}
		if err := r.Follow(ctx); err != nil && ctx.Err() == nil {
			slog.Error("changes to the matches not read, trying again", "err", err)
		}
	}
	r.following.Lock() // so that no room is being opened any more
	defer r.following.Unlock()
	r.working.Wait()
}

// start needs r.mu to be held.
func (r *Rooms) start(ctx context.Context, room *Room) {
	ctx, room.stop = context.WithCancel(ctx)
	for _, work := range room.Work {
		r.working.Go(func() { work(ctx) })
	}
}

// Follow brings the rooms up to date with the database now. A match that cannot be read does
// not stand in the way of the others.
func (r *Rooms) Follow(ctx context.Context) error {
	r.following.Lock()
	defer r.following.Unlock()
	versions, err := r.Store.Versions(ctx)
	if err != nil {
		return err
	}
	var problems []error
	order := make([]string, 0, len(versions))
	for _, v := range versions {
		room := r.Room(v.ID)
		if room == nil {
			err = r.enter(ctx, v.ID)
		} else if err = nil; room.Feed.Fixture().Version != v.Version {
			if err = room.Feed.Load(ctx); err == nil {
				room.Runner.Changed()
			}
		}
		if err != nil && !errors.Is(err, store.ErrNoMatch) { // it can be deleted at any moment
			problems = append(problems, err)
		}
		if r.Room(v.ID) != nil {
			order = append(order, v.ID)
		}
	}
	r.mu.Lock()
	r.order = order
	var gone []*Room
	for id, room := range r.open {
		if !slices.Contains(order, id) {
			delete(r.open, id)
			gone = append(gone, room)
			if room.stop != nil {
				room.stop()
			}
		}
	}
	r.mu.Unlock()
	for _, room := range gone {
		room.Feed.Hide()
	}
	return errors.Join(problems...)
}

func (r *Rooms) enter(ctx context.Context, matchID string) error {
	feed := live.NewFeed(matchID, r.History, r.Keep)
	if err := feed.Load(ctx); err != nil {
		return err
	}
	room, err := r.Build(feed)
	if err != nil {
		return err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.open[matchID] = room
	if r.ctx != nil {
		r.start(r.ctx, room)
	}
	return nil
}
