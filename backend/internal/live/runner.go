package live

import (
	"context"
	"log/slog"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// Umpire decides who may bowl and records what was bowled: Postgres in real life.
type Umpire interface {
	TakeMatch(ctx context.Context, matchID, runnerID string, hold time.Duration) (bool, error)
	ReleaseMatch(ctx context.Context, matchID, runnerID string) error
	SaveBall(ctx context.Context, b cricket.Ball, runnerID string, hold time.Duration) error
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

	for ctx.Err() == nil {
		if !bowling {
			took, err := r.Umpire.TakeMatch(work, matchID, r.ID, r.Interval+grace)
			if err == nil {
				err = r.Feed.Sync(work)
			}
			if err != nil {
				slog.Error("runner cannot follow the match", "runner", r.ID, "err", err)
			}
			if !took || err != nil {
				pause(ctx, r.FollowEvery)
				continue
			}
			bowling, due = true, time.Now()
			slog.Info("bowling", "match", matchID, "runner", r.ID, "after", r.Feed.State().Seq)
		}
		if err := r.bowl(work, outbox); err != nil {
			// The ball may or may not have been saved. Step back, re-read the truth, go again.
			slog.Error("ball not bowled", "runner", r.ID, "err", err)
			bowling = false
			pause(ctx, 250*time.Millisecond)
			continue
		}
		// Keep to a fixed timetable, so time spent saving does not stretch the wait.
		due = due.Add(r.Interval)
		if now := time.Now(); due.Before(now) {
			due = now
		}
		pause(ctx, time.Until(due))
	}

	if bowling {
		if err := r.Umpire.ReleaseMatch(work, matchID, r.ID); err != nil {
			slog.Error("match not handed over", "runner", r.ID, "err", err)
		}
	}
}

func (r *Runner) bowl(ctx context.Context, outbox chan<- cricket.Ball) error {
	ball, _, err := cricket.Simulate(r.Feed.Match, r.Feed.State(), r.Rng, time.Now())
	if err != nil {
		return err
	}
	// Saved first, shown second: a fan can never see a ball that a restart would lose.
	if err := r.Umpire.SaveBall(ctx, ball, r.ID, r.Interval+grace); err != nil {
		return err
	}
	if err := r.Feed.Add(ctx, ball); err != nil {
		return err
	}
	select {
	case outbox <- ball:
	default: // Redis is far behind; other servers will find this ball in the database
	}
	return nil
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

func pause(ctx context.Context, d time.Duration) {
	if d <= 0 {
		return
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
	case <-ctx.Done():
	}
}
