package live

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// Umpire decides who may bowl and records what was bowled: Postgres in real life.
type Umpire interface {
	TakeMatch(ctx context.Context, matchID, runnerID string, hold time.Duration, force bool) (took bool, version int, err error)
	ReleaseMatch(ctx context.Context, matchID, runnerID string) error
	SaveBall(ctx context.Context, b cricket.Ball, after *cricket.State, f *store.Fixture, runnerID string, hold time.Duration) error
}

// Publisher tells the other servers about a ball: Redis in real life.
type Publisher interface {
	Publish(ctx context.Context, d Delivery) error
}

// grace is how late a ball may be before another server takes the match. With a ball
// every 2.5s, a crash costs under half a second and play stays inside the 3s limit.
// Taking over too eagerly is harmless: SaveBall refuses a ball bowled out of turn.
const grace = 300 * time.Millisecond

// Runner bowls a match for as long as staff let it: forever, for the demo. Every server has
// one, but only the server that holds the match bowls. The others follow along, ready to take
// over. In a match that is scored by hand it saves what the scorer says instead.
type Runner struct {
	ID          string
	Feed        *Feed
	Umpire      Umpire
	Publisher   Publisher
	Rng         cricket.Rng
	Interval    time.Duration // between balls, unless staff have set another for the match
	FollowEvery time.Duration // how often a follower checks the database
	// Bowled is called after every ball bowled here, with the scoreboard after it. It must not wait.
	Bowled func(*cricket.Ball, *cricket.State)

	asks    chan ask
	changed chan struct{}
}

// ask is a request for a ball right now. The answer goes into the channel, which
// has room for it, so the runner never waits for whoever asked.
type ask struct {
	play   *cricket.Play // what the scorer says; nil to have one bowled
	seq    int           // the last thing the scorer had seen
	answer chan answer   // nil if nobody asked
}

type answer struct {
	ball cricket.Ball
	err  error
}

func NewRunner(r Runner) *Runner {
	r.asks, r.changed = make(chan ask), make(chan struct{}, 1)
	return &r
}

// Changed says that staff have changed the match. It never waits.
func (r *Runner) Changed() {
	select {
	case r.changed <- struct{}{}:
	default: // it is about to look anyway
	}
}

// BowlNow has the next ball bowled at once. It works on any server: one that was only
// following takes the match over.
func (r *Runner) BowlNow(ctx context.Context) (cricket.Ball, error) {
	return r.ask(ctx, ask{})
}

// Score saves what a scorer says about the next ball. seq is the last thing they had seen. If
// there is something newer, such as the same ball from a second tap, it is store.ErrMovedOn.
func (r *Runner) Score(ctx context.Context, p cricket.Play, seq int) (cricket.Ball, error) {
	return r.ask(ctx, ask{play: &p, seq: seq})
}

func (r *Runner) ask(ctx context.Context, a ask) (cricket.Ball, error) {
	a.answer = make(chan answer, 1)
	select {
	case r.asks <- a:
	case <-ctx.Done():
		return cricket.Ball{}, ctx.Err()
	}
	select {
	case got := <-a.answer:
		return got.ball, got.err
	case <-ctx.Done():
		return cricket.Ball{}, ctx.Err()
	}
}

// busy says whether there is a ball to bowl without anybody asking.
func (r *Runner) busy() bool {
	f := r.Feed.Fixture()
	return f.Playing() && f.Scoring == store.Auto && !f.Over(r.Feed.State())
}

func (r *Runner) interval() time.Duration {
	if own := r.Feed.Fixture().Interval; own > 0 {
		return own
	}
	return r.Interval
}

func (r *Runner) hold() time.Duration { return r.interval() + grace }

// Run bowls until ctx ends, then hands the match over so that a restart does not
// leave a gap in play.
func (r *Runner) Run(ctx context.Context) {
	// A ball that has been started is always finished, even during a shutdown.
	work := context.WithoutCancel(ctx)
	outbox := make(chan cricket.Ball, 16)
	defer close(outbox)
	go r.publish(work, outbox)

	matchID := r.Feed.ID
	bowling := false
	var due time.Time
	var asked ask // set while someone is waiting for a ball

	stop := func() {
		if !bowling {
			return
		}
		bowling = false
		if err := r.Umpire.ReleaseMatch(work, matchID, r.ID); err != nil {
			slog.Error("match not handed over", "match", matchID, "runner", r.ID, "err", err)
		}
	}
	defer stop()

	for ctx.Err() == nil {
		if asked.answer == nil && !r.busy() {
			stop()
			select {
			case asked = <-r.asks:
			case <-r.changed:
			case <-ctx.Done():
			}
			continue
		}
		justTook := !bowling
		if !bowling {
			took, version, err := r.Umpire.TakeMatch(work, matchID, r.ID, r.hold(), asked.answer != nil)
			if err == nil && took && version != r.Feed.Fixture().Version {
				err = r.Feed.Load(work)
			} else if err == nil {
				err = r.Feed.Sync(work)
			}
			if err != nil {
				slog.Error("runner cannot follow the match", "match", matchID, "runner", r.ID, "err", err)
			}
			if !took || err != nil {
				if asked.answer != nil {
					asked.answer <- answer{err: cmpErr(err, store.ErrNoMatch)}
				}
				asked = r.pause(ctx, r.FollowEvery)
				continue
			}
			bowling, due = true, time.Now()
			if asked.answer == nil {
				if !r.busy() {
					continue // staff have stopped it in the meantime
				}
				slog.Info("bowling", "match", matchID, "runner", r.ID, "after", r.Feed.State().Seq)
			}
		}
		ball, err := r.bowl(work, outbox, asked)
		if err != nil && asked.answer != nil && !justTook {
			// Most likely another server took the match, or staff changed it, and we had not
			// noticed yet. Someone is waiting for this ball, so look again and try once more.
			bowling = false
			continue
		}
		if asked.answer != nil {
			asked.answer <- answer{ball, err}
			due = time.Now() // the timetable starts again from here
		}
		if _, refused := errors.AsType[cricket.Refused](err); err != nil && !refused && !errors.Is(err, store.ErrMovedOn) {
			// The ball may or may not have been saved, or another server has taken the
			// match, or staff have changed it. Step back, re-read the truth, go again.
			slog.Warn("ball not bowled", "match", matchID, "runner", r.ID, "err", err)
			bowling = false
			asked = r.pause(ctx, 250*time.Millisecond)
			continue
		}
		// Keep to a fixed timetable, so time spent saving does not stretch the wait.
		due = due.Add(r.interval())
		if now := time.Now(); due.Before(now) {
			due = now
		}
		asked = r.rest(ctx, due)
	}
}

// rest waits until the next ball is due, unless someone asks for it before that, or staff stop
// the match or have it played faster.
func (r *Runner) rest(ctx context.Context, due time.Time) ask {
	for {
		timer := time.NewTimer(max(0, time.Until(due)))
		select {
		case a := <-r.asks:
			timer.Stop()
			return a
		case <-timer.C:
			return ask{}
		case <-ctx.Done():
			timer.Stop()
			return ask{}
		case <-r.changed:
			timer.Stop()
			if !r.busy() {
				return ask{}
			}
			if sooner := time.Now().Add(r.interval()); sooner.Before(due) {
				due = sooner
			}
		}
	}
}

func cmpErr(err, otherwise error) error {
	if err != nil {
		return err
	}
	return otherwise
}

func (r *Runner) bowl(ctx context.Context, outbox chan<- cricket.Ball, asked ask) (cricket.Ball, error) {
	fixture, state, now := r.Feed.Fixture(), r.Feed.State(), time.Now()
	var ball cricket.Ball
	var after *cricket.State
	var err error
	switch {
	case asked.play != nil && asked.seq != state.Seq:
		return ball, store.ErrMovedOn
	case fixture.Over(state):
		return ball, cricket.Refused("This match is over.")
	case !fixture.Playing():
		return ball, cricket.Refused("Start the match first.")
	case asked.play != nil && fixture.Scoring != store.Manual:
		return ball, cricket.Refused("The computer bowls this match. Change that in its settings to score it yourself.")
	case asked.play == nil && fixture.Scoring != store.Auto:
		return ball, cricket.Refused("This match is scored by hand.")
	case asked.play != nil:
		ball, after, err = cricket.Record(&fixture.Match, state, *asked.play, now)
	default:
		ball, after, err = fixture.Conditions.Simulate(&fixture.Match, state, r.Rng, now)
	}
	if err != nil {
		return ball, err
	}
	// Saved first, shown second: a fan can never see a ball that a restart would lose.
	if err := r.Umpire.SaveBall(ctx, ball, after, fixture, r.ID, r.hold()); err != nil {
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
	return ask{}
}
