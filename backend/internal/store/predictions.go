package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

var (
	ErrOverStarted      = errors.New("that over has already started")
	ErrAlreadyPredicted = errors.New("this fan has already predicted that over")
)

// Predictions of a match share this lock with each other but not with a ball: while a
// ball is being saved no prediction can be, and the other way round. Postgres queues
// them in order, so a crowd of predictions cannot keep a ball waiting for long.
const (
	sharePredictions = `select pg_advisory_xact_lock_shared('predictions'::regclass::oid::int, hashtext($1))`
	closePredictions = `select pg_advisory_xact_lock('predictions'::regclass::oid::int, hashtext($1))`
)

type Prediction struct {
	Loop    int    `json:"loop"`
	Innings int    `json:"innings"`
	Over    int    `json:"over"`
	Bucket  string `json:"bucket"`
	Runs    *int   `json:"runs"`   // what the over brought; null until it ends, or if it never came
	Points  *int   `json:"points"` // null until the over ends
}

// AddPrediction saves a prediction, unless the over has started, its innings has ended or
// the fan already has one for it.
func (s *Store) AddPrediction(ctx context.Context, matchID, userID string, over cricket.OverID, bucket string) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	// Sent together, these run as one transaction. The second looks at the balls only
	// after the first has the lock, so it sees any ball that got there before it.
	batch := &pgx.Batch{}
	batch.Queue(sharePredictions, matchID)
	batch.Queue(`
		insert into predictions (match_id, loop, innings, over, user_id, bucket)
		select $1, $2, $3, $4, $5, $6
		where not exists (
		  select 1
		  from (select loop, innings, over, ends_innings from balls where match_id = $1 order by seq desc limit 1) as last
		  where (last.loop, last.innings, last.over) >= ($2::int, $3::smallint, $4::smallint)
		     or (last.ends_innings and (last.loop, last.innings) = ($2::int, $3::smallint)))`,
		matchID, over.Loop, over.Innings, over.Over, userID, bucket)
	results := s.pool.SendBatch(ctx, batch)
	if _, err := results.Exec(); err != nil {
		results.Close()
		return err
	}
	tag, err := results.Exec()
	if closed := results.Close(); err == nil {
		err = closed
	}
	if refused, ok := errors.AsType[*pgconn.PgError](err); ok && refused.Code == uniqueViolation {
		return ErrAlreadyPredicted
	}
	if err == nil && tag.RowsAffected() == 0 {
		return ErrOverStarted
	}
	return err
}

// scorePredictions gives out the points for the over that a ball has just ended. It is
// part of saving that ball, so points can be neither lost nor given twice.
func scorePredictions(ctx context.Context, tx pgx.Tx, after *cricket.State) error {
	inn, over := after.Current(), after.LastOver()
	runs := inn.OverRuns[over.Over-1]
	if _, err := tx.Exec(ctx, `
		update predictions p set runs = $5, points = worth.points
		from unnest($6::text[], $7::int[]) as worth(bucket, points)
		where p.match_id = $1 and p.loop = $2 and p.innings = $3 and p.over = $4
		  and p.bucket = worth.bucket and p.points is null`,
		after.MatchID, over.Loop, over.Innings, over.Over, runs, cricket.Buckets, cricket.BucketPoints(runs)); err != nil {
		return err
	}
	if !inn.Done {
		return nil
	}
	// The overs that were still to come in this innings never will.
	_, err := tx.Exec(ctx, `
		update predictions set points = 0
		where match_id = $1 and loop = $2 and innings = $3 and over > $4 and points is null`,
		after.MatchID, over.Loop, over.Innings, over.Over)
	return err
}

// PredictionsBy returns a fan's latest predictions, newest first.
func (s *Store) PredictionsBy(ctx context.Context, matchID, userID string, limit int) ([]Prediction, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `
		select loop, innings, over, bucket, runs, points from predictions
		where match_id = $1 and user_id = $2
		order by loop desc, innings desc, over desc limit $3`, matchID, userID, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Prediction])
}

// Standing is one line of the leaderboard. Fans with equal points share a rank.
type Standing struct {
	Rank   int    `json:"rank"`
	UserID string `json:"userId"`
	Name   string `json:"name"`
	Points int    `json:"points"`
}

const selectStandings = `
	with totals as (
	  select user_id, coalesce(sum(points), 0)::int as points
	  from predictions where match_id = $1 group by user_id
	), ranked as (
	  select user_id, points, rank() over (order by points desc) as rank from totals
	)
	select rank, user_id::text, name, points from ranked join users on users.id = user_id `

func (s *Store) standings(ctx context.Context, rest string, args ...any) ([]Standing, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, selectStandings+rest, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Standing])
}

// Standings returns the top of the leaderboard: everyone who has predicted, by the points
// they have earned since the match was first played.
func (s *Store) Standings(ctx context.Context, matchID string, limit int) ([]Standing, error) {
	return s.standings(ctx, `order by rank, name, user_id limit $2`, matchID, limit)
}

// StandingOf returns one fan's line, or nil if they have never predicted.
func (s *Store) StandingOf(ctx context.Context, matchID, userID string) (*Standing, error) {
	found, err := s.standings(ctx, `where user_id = $2`, matchID, userID)
	if err != nil || len(found) == 0 {
		return nil, err
	}
	return &found[0], nil
}
