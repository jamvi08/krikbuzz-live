package live

import (
	"context"
	"log/slog"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// Umpire decides who may bowl and records what was bowled: Postgres in real life.
type Umpire interface {
	TakeMatch(ctx context.Context, matchID, runnerID string, hold time.Duration, force bool) (bool, error)
	ReleaseMatch(ctx context.Context, matchID, runnerID string) error
	SaveBall(ctx context.Context, b cricket.Ball, after *cricket.State, runnerID string, hold time.Duration) error
}

// Publisher tells the other servers about a ball: Redis in real life.
type Publisher interface {
	Publish(ctx context.Context, d Delivery) error
}

// grace is how late a ball may be before another server takes the match. With a ball
// every 2.5s, a crash costs under half a second and play stays inside the 3s limit.
// Taking over too eagerly is harmless: SaveBall refuses a ball bowled out of turn.
const grace = 300 * time.Millisecond

// Runner bowls the match forever. Every server has one, but only the server that
// holds the match bowls. The others follow along, ready to take over.
type Runner struct {
	ID          string
	Feed        *Feed
	Umpire      Umpire
	Publisher   Publisher
	Rng         cricket.Rng
	Interval    time.Duration // between balls
	FollowEvery time.Duration // how often a follower checks the database
	// Bowled is called after every ball bowled here, with the scoreboard after it. It must not wait.
	Bowled func(*cricket.Ball, *cricket.State)

	asks chan ask
}

// ask is a request for a ball right now. The answer goes into the channel, which
// has room for it, so the runner never waits for whoever asked.
type ask chan answer

type answer struct {
	ball cricket.Ball
	err  error
}

func NewRunner(r Runner) *Runner {
	r.asks = make(chan ask)
	return &r
}

// BowlNow has the next ball bowled at once. It works on any server: one that was only
// following takes the match over.
func (r *Runner) BowlNow(ctx context.Context) (cricket.Ball, error) {
	a := make(ask, 1)
	select {
	case r.asks <- a:
	case <-ctx.Done():
		return cricket.Ball{}, ctx.Err()
	}
	select {
	case got := <-a:
		return got.ball, got.err
	case <-ctx.Done():
		return cricket.Ball{}, ctx.Err()
	}
}

// Run bowls until ctx ends, then hands the match over so that a restart does not
// leave a gap in play.
func (r *Runner) Run(ctx context.Context) {
	// A ball that has been started is always finished, even during a shutdown.
	work := context.WithoutCancel(ctx)
	outbox := make(chan cricket.Ball, 16)
	defer close(outbox)
	go r.publish(work, outbox)

	matchID := r.Feed.Match.ID
	bowling := false
	var due time.Time
	var asked ask // set while someone is waiting for a ball

	for ctx.Err() == nil {
		justTook := !bowling
		if !bowling {
			took, err := r.Umpire.TakeMatch(work, matchID, r.ID, r.Interval+grace, asked != nil)
			if err == nil {
				err = r.Feed.Sync(work)
			}
			if err != nil {
				slog.Error("runner cannot follow the match", "runner", r.ID, "err", err)
			}
			if !took || err != nil {
				if asked != nil {
					asked <- answer{err: err}
				}
				asked = r.pause(ctx, r.FollowEvery)
				continue
			}
			bowling, due = true, time.Now()
			slog.Info("bowling", "match", matchID, "runner", r.ID, "after", r.Feed.State().Seq)
		}
		ball, err := r.bowl(work, outbox)
		if err != nil && asked != nil && !justTook {
			// Most likely another server took the match and we had not noticed yet.
			// Someone is waiting for this ball, so take it back and try once more.
			bowling = false
			continue
		}
		if asked != nil {
			asked <- answer{ball, err}
			due = time.Now() // the timetable starts again from here
		}
		if err != nil {
			// The ball may or may not have been saved, or another server has taken the
			// match. Step back, re-read the truth, go again.
			slog.Warn("ball not bowled", "runner", r.ID, "err", err)
			bowling = false
			asked = r.pause(ctx, 250*time.Millisecond)
			continue
		}
		// Keep to a fixed timetable, so time spent saving does not stretch the wait.
		due = due.Add(r.Interval)
		if now := time.Now(); due.Before(now) {
			due = now
		}
		asked = r.pause(ctx, time.Until(due))
	}

	if bowling {
		if err := r.Umpire.ReleaseMatch(work, matchID, r.ID); err != nil {
			slog.Error("match not handed over", "runner", r.ID, "err", err)
		}
	}
}

func (r *Runner) bowl(ctx context.Context, outbox chan<- cricket.Ball) (cricket.Ball, error) {
	ball, after, err := cricket.Simulate(r.Feed.Match, r.Feed.State(), r.Rng, time.Now())
	if err != nil {
		return ball, err
	}
	// Saved first, shown second: a fan can never see a ball that a restart would lose.
	if err := r.Umpire.SaveBall(ctx, ball, after, r.ID, r.Interval+grace); err != nil {
		return ball, err
	}
	if err := r.Feed.Add(ctx, ball); err != nil {
		return ball, err
	}
	r.Bowled(&ball, after)
	select {
	case outbox <- ball:
	default: // Redis is far behind; other servers will find this ball in the database
	}
	return ball, nil
}

// publish runs beside the bowling so that a slow or dead Redis can never delay a
// ball. It is best effort: our own fans already have the ball, and other servers
// find anything lost here in the database a moment later.
func (r *Runner) publish(ctx context.Context, outbox <-chan cricket.Ball) {
	failing := false
	for ball := range outbox {
		d, err := newDelivery(ball)
		if err == nil {
			err = r.Publisher.Publish(ctx, d)
		}
		if failed := err != nil; failed != failing {
			failing = failed
			if failing {
				slog.Warn("Redis is unreachable; other servers will follow through Postgres", "err", err)
			} else {
				slog.Info("Redis is back")
			}
		}
	}
}

// pause waits, unless someone asks for a ball: then it returns at once with the ask.
func (r *Runner) pause(ctx context.Context, d time.Duration) ask {
	timer := time.NewTimer(max(0, d))
	defer timer.Stop()
	select {
	case a := <-r.asks:
		return a
	case <-timer.C:
	case <-ctx.Done():
	}
	return nil
}
