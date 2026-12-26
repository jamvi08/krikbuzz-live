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

// ErrLostMatch means the match moved on without us: another server is bowling it now.
var ErrLostMatch = errors.New("another server is bowling this match")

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

// SaveMatch adds a match if it is not there yet.
func (s *Store) SaveMatch(ctx context.Context, m *cricket.Match) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	_, err := s.pool.Exec(ctx, `
		insert into matches (id, title, venue, overs, teams) values ($1, $2, $3, $4, $5)
		on conflict (id) do nothing`,
		m.ID, m.Title, m.Venue, m.Overs, m.Teams)
	return err
}

func (s *Store) Matches(ctx context.Context) ([]*cricket.Match, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `select id, title, venue, overs, teams from matches order by created_at, id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (*cricket.Match, error) {
		m := &cricket.Match{}
		return m, row.Scan(&m.ID, &m.Title, &m.Venue, &m.Overs, &m.Teams)
	})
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
	rows, err := s.pool.Query(ctx, selectBalls+where, args...)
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

// CurrentLoop returns the match being played now from its first ball, which is
// everything needed to rebuild the scoreboard after a restart.
func (s *Store) CurrentLoop(ctx context.Context, matchID string) ([]cricket.Ball, error) {
	return s.balls(ctx, `
		where match_id = $1 and loop = (select max(loop) from balls where match_id = $1)
		order by seq`, matchID)
}

// TakeMatch asks for the right to bowl. Only one server has it at a time; if that
// server has not bowled again after hold, the next one to ask gets it. With force it
// changes hands at once; the old holder finds out when its next ball is refused.
func (s *Store) TakeMatch(ctx context.Context, matchID, runnerID string, hold time.Duration, force bool) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	tag, err := s.pool.Exec(ctx, `
		update matches set runner_id = $2, lease_until = now() + $3::interval
		where id = $1 and (runner_id = $2 or lease_until < now() or $4)`,
		matchID, runnerID, hold, force)
	return tag.RowsAffected() == 1, err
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
// ended an over, and keeps the right to bowl for another hold: all of it or none. after
// is the scoreboard with this ball on it. The update only works if we still hold the
// match and it is exactly one ball behind, and that is what guarantees seq never has a
// gap or a duplicate.
func (s *Store) SaveBall(ctx context.Context, b cricket.Ball, after *cricket.State, runnerID string, hold time.Duration) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `
			update matches set last_seq = $2, lease_until = now() + $4::interval
			where id = $1 and last_seq = $2 - 1 and runner_id = $3`,
			b.MatchID, b.Seq, runnerID, hold)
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
		return scorePredictions(ctx, tx, after)
	})
}
