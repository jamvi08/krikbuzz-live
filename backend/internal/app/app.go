// Package app puts the pieces together into one running server.
package app

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/api"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

type Config struct {
	Addr         string // host:port to listen on
	DatabaseURL  string
	RedisURL     string
	BallInterval time.Duration

	// The rest have sensible defaults and are only changed by tests.
	rng         cricket.Rng
	keep        int
	followEvery time.Duration
	history     func(live.History) live.History
}

type App struct {
	Addr string

	feeds      map[string]*live.Feed
	hub        *live.Hub
	server     *http.Server
	store      *store.Store
	redis      *live.Redis
	stopWork   context.CancelFunc
	background sync.WaitGroup
}

// Start returns once the server is accepting requests.
func Start(ctx context.Context, cfg Config) (*App, error) {
	if cfg.rng == nil {
		cfg.rng = cricket.SecureRng
	}
	if cfg.keep == 0 {
		cfg.keep = live.DefaultKeep
	}
	if cfg.followEvery == 0 {
		cfg.followEvery = 100 * time.Millisecond
	}

	db, err := store.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return nil, err
	}
	redis, err := live.OpenRedis(cfg.RedisURL)
	if err != nil {
		db.Close()
		return nil, err
	}
	a := &App{feeds: map[string]*live.Feed{}, hub: live.NewHub(), store: db, redis: redis}
	if err := a.start(ctx, cfg); err != nil {
		redis.Close()
		db.Close()
		return nil, err
	}
	return a, nil
}

func (a *App) start(ctx context.Context, cfg Config) error {
	demo := cricket.DemoMatch()
	if err := a.store.SaveMatch(ctx, demo); err != nil {
		return err
	}
	matches, err := a.store.Matches(ctx)
	if err != nil {
		return err
	}
	var history live.History = a.store
	if cfg.history != nil {
		history = cfg.history(history)
	}
	var order []string
	for _, m := range matches {
		feed := live.NewFeed(m, history, cfg.keep)
		if err := feed.Load(ctx); err != nil {
			return err
		}
		a.feeds[m.ID] = feed
		order = append(order, m.ID)
	}

	listener, err := net.Listen("tcp", cfg.Addr)
	if err != nil {
		return err
	}
	a.Addr = listener.Addr().String()
	a.server = &http.Server{
		Handler:           (&api.API{Feeds: a.feeds, Order: order, Hub: a.hub}).Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	runner := &live.Runner{
		ID: rand.Text(), Feed: a.feeds[demo.ID], Umpire: a.store, Publisher: a.redis,
		Rng: cfg.rng, Interval: cfg.BallInterval, FollowEvery: cfg.followEvery,
	}

	work, stop := context.WithCancel(context.Background())
	a.stopWork = stop
	a.background.Go(func() { a.redis.Listen(work, a.feeds) })
	a.background.Go(func() { runner.Run(work) })
	a.background.Go(func() {
		if err := a.server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
			slog.Error("web server stopped", "err", err)
		}
	})
	return nil
}

// Close hands the match to another server, tells fans to reconnect, then lets go of
// the databases.
func (a *App) Close() error {
	a.stopWork()
	a.hub.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	err := a.server.Shutdown(ctx)
	a.background.Wait()
	a.redis.Close()
	a.store.Close()
	return err
}
