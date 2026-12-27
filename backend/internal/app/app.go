// Package app puts the pieces together into one running server.
package app

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ai"
	"github.com/jamvi08/krikbuzz-live/backend/internal/alerts"
	"github.com/jamvi08/krikbuzz-live/backend/internal/api"
	"github.com/jamvi08/krikbuzz-live/backend/internal/ask"
	"github.com/jamvi08/krikbuzz-live/backend/internal/auth"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cards"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/limit"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/mail"
	"github.com/jamvi08/krikbuzz-live/backend/internal/moderation"
	"github.com/jamvi08/krikbuzz-live/backend/internal/rooms"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
	"github.com/jamvi08/krikbuzz-live/backend/internal/story"
)

type Config struct {
	Addr         string // host:port to listen on
	DatabaseURL  string
	RedisURL     string
	BallInterval time.Duration
	JWTSecret    string // signs login tokens; every server needs the same one
	// The one admin account. Leave both empty to have none.
	AdminEmail, AdminPassword string
	// The keys for the AI. Without any there is still commentary, but no line of it is
	// live, chat is checked by the word list only, and only common questions are answered.
	GroqKey, GeminiKey string
	// The private key for wicket alerts, and how the browser makers can reach us about them.
	// Without a key there are no alerts.
	AlertKey, AlertContact string
	// Apple's push key, for the score on the lock screens of iPhones. Without it there is none.
	AppleKey, AppleKeyID, AppleTeamID string
	// The key for Mailgun and the domain that is set up there. Without them no emails are sent.
	MailKey, MailDomain string
	MailURL             string // for a domain in the EU
	// ClientHeader is where our proxy writes a fan's own address, if there is a proxy.
	ClientHeader string

	// The rest have sensible defaults and are only changed by tests.
	rng         cricket.Rng
	keep        int
	followEvery time.Duration
	history     func(live.History) live.History
	bcryptCost  int
	aiURL       string // for every provider
	chatWindow  time.Duration
	mailAgain   time.Duration // before the same address gets another email
	anyService  bool          // alerts may go to a stand-in for Google and the others
	appleURL    string
	cardsEvery  time.Duration // between two messages to the cards
}

type App struct {
	Addr string

	rooms      *rooms.Rooms
	hub        *live.Hub
	server     *http.Server
	store      *store.Store
	redis      *redis.Client
	post       *api.Post // nil without a key for it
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
	if cfg.bcryptCost == 0 {
		cfg.bcryptCost = bcrypt.DefaultCost
	}
	if cfg.mailAgain == 0 {
		cfg.mailAgain = 30 * time.Second
	}
	if cfg.chatWindow == 0 {
		cfg.chatWindow = 10 * time.Second
	}

	db, err := store.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return nil, err
	}
	messenger, err := openRedis(cfg.RedisURL)
	if err != nil {
		db.Close()
		return nil, err
	}
	a := &App{hub: live.NewHub(), store: db, redis: messenger}
	if err := a.start(ctx, cfg); err != nil {
		messenger.Close()
		db.Close()
		return nil, err
	}
	return a, nil
}

func openRedis(url string) (*redis.Client, error) {
	opts, err := redis.ParseURL(url)
	if err != nil {
		return nil, err
	}
	// Give up quickly: nothing we use Redis for is worth waiting for.
	opts.DialTimeout = 500 * time.Millisecond
	opts.WriteTimeout = 500 * time.Millisecond
	opts.ReadTimeout = 500 * time.Millisecond
	opts.DialerRetries = 1
	opts.MaxRetries = -1
	return redis.NewClient(opts), nil
}

func (a *App) accounts(ctx context.Context, cfg Config) (*auth.Auth, error) {
	accounts, err := auth.New(cfg.JWTSecret, a.store,
		&limit.Failures{Redis: a.redis, Max: 10, Window: 15 * time.Minute}, cfg.bcryptCost)
	if err != nil {
		return nil, err
	}
	if cfg.AdminEmail == "" && cfg.AdminPassword == "" {
		return accounts, nil
	}
	email := api.CleanEmail(cfg.AdminEmail)
	if email == "" || len(cfg.AdminPassword) < 12 || len(cfg.AdminPassword) > auth.MaxPassword {
		return nil, errors.New("the admin needs a valid ADMIN_EMAIL and an ADMIN_PASSWORD of 12 to 72 characters")
	}
	return accounts, accounts.EnsureAdmin(ctx, email, "Admin", cfg.AdminPassword)
}

func (a *App) start(ctx context.Context, cfg Config) error {
	accounts, err := a.accounts(ctx, cfg)
	if err != nil {
		return err
	}
	// The demo is always there and never ends. Staff can only switch it off.
	demo := &store.Fixture{Match: *cricket.DemoMatch(), Phase: store.Live, Shown: true, Scoring: store.Auto, Repeats: true}
	if err := a.store.AddMatch(ctx, demo); err != nil && !errors.Is(err, store.ErrTaken) {
		return err
	}
	if err := a.store.LinkMatches(ctx); err != nil {
		slog.Error("some players have no page yet", "err", err) // the matches go on without
	}
	var history live.History = a.store
	if cfg.history != nil {
		history = cfg.history(history)
	}
	messenger := &live.Redis{Client: a.redis}
	providers := ai.Providers(cfg.GroqKey, cfg.GeminiKey)
	if cfg.aiURL != "" {
		for name, p := range providers {
			providers[name] = ai.Provider{URL: cfg.aiURL, Key: p.Key}
		}
	}
	var lines, summaries story.Asker
	desk := &ask.Desk{Cache: a.redis}
	if len(providers) > 0 {
		lines = &ai.Client{Providers: providers, PerTry: story.LinePerTry, Models: story.LineModels}
		summaries = &ai.Client{Providers: providers, PerTry: story.SummaryPerTry, Models: story.SummaryModels}
		desk.AI = &ai.Client{Providers: providers, PerTry: ask.PerTry, Models: ask.Models}
	}
	var apple *cards.Apple
	if cfg.AppleKey != "" {
		if apple, err = cards.NewApple(cfg.AppleKey, cfg.AppleKeyID, cfg.AppleTeamID, cfg.appleURL); err != nil {
			slog.Error("no score on the lock screens of iPhones", "err", err) // the matches go on without
		}
	}
	runnerID := rand.Text()
	a.rooms = &rooms.Rooms{
		History: history, Keep: cfg.keep, Store: a.store, Every: min(time.Second, 10*cfg.followEvery),
		Build: func(feed *live.Feed) (*rooms.Room, error) {
			room := &rooms.Room{Feed: feed}
			teller := &story.Teller{
				MatchID: feed.ID, Match: feed.Match, Archive: a.store, State: feed.State,
				Watched: func(ctx context.Context) bool { return messenger.Watched(ctx, feed) },
				Told: func(ctx context.Context) {
					feed.Writing.Nudge()
					messenger.StorySaved(ctx, feed.ID) // if this fails, the others look every second
				},
				Lines: lines, Summaries: summaries,
			}
			if err := teller.Prepare(); err != nil {
				return nil, err
			}
			bowled := func(*cricket.Ball, *cricket.State) { teller.Bowled() }
			if cfg.AlertKey != "" {
				sender, err := alerts.New(feed.ID, feed.Match, a.store, cfg.AlertKey, cfg.AlertContact)
				if err != nil {
					return nil, err
				}
				sender.AnyService = cfg.anyService
				bowled = func(b *cricket.Ball, after *cricket.State) {
					teller.Bowled()
					sender.Bowled(b, after)
				}
				room.Alerts, room.Work = sender, append(room.Work, sender.Run)
			}
			if apple != nil {
				room.Cards = &cards.Sender{
					Feed: feed, Apple: apple, Directory: a.store, Between: cfg.cardsEvery,
					Turn: func(ctx context.Context, matchID string, hold time.Duration) bool {
						return messenger.Turn(ctx, "cards:"+matchID, runnerID, hold)
					},
				}
				room.Work = append(room.Work, room.Cards.Run)
			}
			room.Runner = live.NewRunner(live.Runner{
				ID: runnerID, Feed: feed, Umpire: a.store, Publisher: messenger, Bowled: bowled,
				Rng: cfg.rng, Interval: cfg.BallInterval, FollowEvery: cfg.followEvery,
			})
			room.Work = append(room.Work, room.Runner.Run, teller.Run,
				func(ctx context.Context) { feed.Board.Follow(ctx, feed, a.store) },
				func(ctx context.Context) { feed.Fives.Follow(ctx, feed, a.store) },
				func(ctx context.Context) { feed.Chat.Follow(ctx, live.ChatOf(a.store, feed.ID)) },
				func(ctx context.Context) { feed.Writing.Follow(ctx, live.StoriesOf(a.store, feed.ID)) },
			)
			return room, nil
		},
	}
	if err := a.rooms.Open(ctx); err != nil {
		return err
	}
	web := &api.API{
		Rooms: a.rooms, Auth: accounts, Store: a.store, Messenger: messenger,
		ChatRate: &limit.Rate{Redis: a.redis, Max: 5, Window: cfg.chatWindow},
		AskRate:  &limit.Rate{Redis: a.redis, Max: 10, Window: time.Minute}, Desk: desk,
		Hub: a.hub, ClientHeader: cfg.ClientHeader,
	}
	if cfg.MailKey != "" && cfg.MailDomain != "" {
		a.post = &api.Post{
			Mailgun: &mail.Mailgun{Key: cfg.MailKey, Domain: cfg.MailDomain, URL: cmp.Or(cfg.MailURL, "https://api.mailgun.net")},
			Limits: []api.Limit{
				{By: "address", Rate: &limit.Rate{Redis: a.redis, Max: 1, Window: cfg.mailAgain}},
				{By: "address", Rate: &limit.Rate{Redis: a.redis, Max: 10, Window: 24 * time.Hour}},
				{By: "client", Rate: &limit.Rate{Redis: a.redis, Max: 20, Window: time.Hour}},
			},
			All: &limit.Rate{Redis: a.redis, Max: 100, Window: 24 * time.Hour}, // Mailgun's free plan
		}
		web.Post = a.post
	}
	if cfg.GroqKey != "" {
		web.Moderator = moderation.New(&ai.Client{
			Providers: providers, PerTry: moderation.PerTry, Models: moderation.Models,
		}, a.redis)
	}

	listener, err := net.Listen("tcp", cfg.Addr)
	if err != nil {
		return err
	}
	a.Addr = listener.Addr().String()
	a.server = &http.Server{Handler: web.Handler(), ReadHeaderTimeout: 10 * time.Second}

	work, stop := context.WithCancel(context.Background())
	a.stopWork = stop
	a.background.Go(func() { messenger.Listen(work, a.rooms) })
	a.background.Go(func() { messenger.Watch(work, a.rooms) })
	a.background.Go(func() { a.rooms.Run(work) })
	a.background.Go(func() { a.catchUp(work) })
	if web.Moderator != nil {
		a.background.Go(func() { web.Moderator.Run(work) })
	}
	a.background.Go(func() {
		if err := a.server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
			slog.Error("web server stopped", "err", err)
		}
	})
	return nil
}

// catchUp writes down what players did in matches that ended without that: now, and once more
// for those that an older server still ends while it is being replaced.
func (a *App) catchUp(ctx context.Context) {
	for _, wait := range []time.Duration{0, 15 * time.Minute} {
		select {
		case <-time.After(wait):
		case <-ctx.Done():
			return
		}
		if err := a.store.CatchUpScores(ctx); err != nil && ctx.Err() == nil {
			slog.Error("some scores of players are missing", "err", err)
		}
	}
}

// Close hands the matches to another server, tells fans to reconnect, then lets go of
// the databases.
func (a *App) Close() error {
	a.stopWork()
	a.hub.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	err := a.server.Shutdown(ctx)
	a.background.Wait()
	if a.post != nil {
		a.post.Wait()
	}
	a.redis.Close()
	a.store.Close()
	return err
}
