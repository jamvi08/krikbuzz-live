// Package store is the only code that talks to Postgres.
package store

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// ErrLostMatch means the match moved on without us: another server is bowling it now, or staff
// have changed it.
var ErrLostMatch = errors.New("another server is bowling this match, or it was changed")

// ReplayLoops is how many repeats of the match a returning fan can catch up on
// (about an hour each), so since=0 stays a sane size on a match that never ends.
const ReplayLoops = 5

const queryTimeout = 5 * time.Second

const migrationLock = 727001 // any number, as long as nothing else uses it

//go:embed migrations/*.sql
var migrations embed.FS

type Store struct{ pool *pgxpool.Pool }

// Open connects to Postgres and brings the tables up to date.
func Open(ctx context.Context, url string) (*Store, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, err
	}
	if err := migrate(ctx, pool); err != nil {
		pool.Close()
		return nil, fmt.Errorf("preparing the database: %w", err)
	}
	return &Store{pool}, nil
}

func (s *Store) Close() { s.pool.Close() }

func migrate(ctx context.Context, pool *pgxpool.Pool) error {
	files, err := fs.Sub(migrations, "migrations")
	if err != nil {
		return err
	}
	// Two servers starting together must not both create the tables, so the second
	// one waits here until the first is done.
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, "select pg_advisory_lock($1)", migrationLock); err != nil {
		return err
	}
	defer conn.Exec(context.WithoutCancel(ctx), "select pg_advisory_unlock($1)", migrationLock)

	db := stdlib.OpenDBFromPool(pool)
	defer db.Close()
	provider, err := goose.NewProvider(goose.DialectPostgres, db, files)
	if err != nil {
		return err
	}
	_, err = provider.Up(ctx)
	return err
}

const selectBalls = `
	select match_id, seq, loop, innings, over, ball, batter, non_striker, bowler,
	       runs_bat, extras, coalesce(extra, ''), runs, legal,
	       coalesce(wicket_kind, ''), coalesce(wicket_player, ''), coalesce(wicket_fielder, ''),
	       coalesce(shot, ''), coalesce(zone, ''), length, speed,
	       score_runs, score_wickets, score_overs, ts
	from balls `

func (s *Store) balls(ctx context.Context, where string, args ...any) ([]cricket.Ball, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return readBalls(ctx, s.pool, where, args...)
}

// asked is the pool or a transaction.
type asked interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func readBalls(ctx context.Context, from asked, where string, args ...any) ([]cricket.Ball, error) {
	rows, err := from.Query(ctx, selectBalls+where, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (cricket.Ball, error) {
		b := cricket.Ball{Type: "ball"}
		var w cricket.Wicket
		var ts time.Time
		err := row.Scan(&b.MatchID, &b.Seq, &b.Loop, &b.Innings, &b.Over, &b.Ball, &b.Batter, &b.NonStriker, &b.Bowler,
			&b.RunsBat, &b.Extras, &b.Extra, &b.Runs, &b.Legal,
			&w.Kind, &w.Player, &w.Fielder,
			&b.Shot, &b.Zone, &b.Length, &b.Speed,
			&b.Score.Runs, &b.Score.Wickets, &b.Score.Overs, &ts)
		if w.Kind != "" {
			b.Wicket = &w
		}
		b.TS = cricket.Timestamp(ts)
		return b, err
	})
}

// BallsSince returns every ball after seq, oldest first, going back at most ReplayLoops.
func (s *Store) BallsSince(ctx context.Context, matchID string, seq int) ([]cricket.Ball, error) {
	return s.balls(ctx, `
		where match_id = $1 and seq > $2
		  and loop > (select coalesce(max(loop), 0) from balls where match_id = $1) - $3
		order by seq`, matchID, seq, ReplayLoops)
}

const currentLoop = `
	where match_id = $1 and loop = (select max(loop) from balls where match_id = $1)
	order by seq`

// TakeMatch asks for the right to bowl. Only one server has it at a time; if that
// server has not bowled again after hold, the next one to ask gets it. With force it
// changes hands at once; the old holder finds out when its next ball is refused. version is
// that of the match now.
func (s *Store) TakeMatch(ctx context.Context, matchID, runnerID string, hold time.Duration, force bool) (took bool, version int, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err = s.pool.QueryRow(ctx, `
		update matches set runner_id = $2, lease_until = now() + $3::interval
		where id = $1 and (runner_id = $2 or lease_until < now() or $4) returning version`,
		matchID, runnerID, hold, force).Scan(&version)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, 0, nil
	}
	return err == nil, version, err
}

// ReleaseMatch hands the match over at once instead of making others wait.
func (s *Store) ReleaseMatch(ctx context.Context, matchID, runnerID string) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	_, err := s.pool.Exec(ctx,
		`update matches set lease_until = 'epoch' where id = $1 and runner_id = $2`, matchID, runnerID)
	return err
}

// SaveBall stores a ball, moves the match forward, scores the predictions if the ball
// ended an over, the fives and what everybody did if it ended the match, and keeps the right to
// bowl for another hold: all of it or none. after is the scoreboard with this ball on it. The update only works if we still hold the
// match and it is exactly one ball behind, and that is what guarantees seq never has a
// gap or a duplicate. It also needs f to be the latest version of the match, so no ball is
// bowled after staff have paused it. If this ball decides the match, it is finished.
func (s *Store) SaveBall(ctx context.Context, b cricket.Ball, after *cricket.State, f *Fixture, runnerID string, hold time.Duration) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `
			update matches set last_seq = $2, lease_until = now() + $4::interval,
			  phase = case when $6 then 'finished' else phase end, version = version + case when $6 then 1 else 0 end
			where id = $1 and last_seq = $2 - 1 and runner_id = $3 and version = $5`,
			b.MatchID, b.Seq, runnerID, hold, f.Version, f.Over(after))
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return ErrLostMatch
		}
		if _, err := tx.Exec(ctx, closePredictions, b.MatchID); err != nil {
			return err
		}
		var w cricket.Wicket
		if b.Wicket != nil {
			w = *b.Wicket
		}
		_, err = tx.Exec(ctx, `
			insert into balls (match_id, seq, loop, innings, over, ball, batter, non_striker, bowler,
			  runs_bat, extras, extra, runs, legal, wicket_kind, wicket_player, wicket_fielder,
			  shot, zone, length, speed, score_runs, score_wickets, score_overs, ts, ends_innings)
			values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, nullif($12, ''), $13, $14,
			  nullif($15, ''), nullif($16, ''), nullif($17, ''), nullif($18, ''), nullif($19, ''),
			  $20, $21, $22, $23, $24, $25::text::timestamptz, $26)`,
			b.MatchID, b.Seq, b.Loop, b.Innings, b.Over, b.Ball, b.Batter, b.NonStriker, b.Bowler,
			b.RunsBat, b.Extras, b.Extra, b.Runs, b.Legal, w.Kind, w.Player, w.Fielder,
			b.Shot, b.Zone, b.Length, b.Speed, b.Score.Runs, b.Score.Wickets, b.Score.Overs, b.TS, after.Current().Done)
		if err != nil || !after.OverEnded() {
			return err
		}
		if err := scorePredictions(ctx, tx, after); err != nil || after.Result == "" {
			return err
		}
		if err := finishFives(ctx, tx, f, after); err != nil {
			return err
		}
		return recordScores(ctx, tx, f, after, b.TS)
	})
}
