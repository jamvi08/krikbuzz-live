package store

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// Kinds of story.
const (
	Commentary = "commentary"
	Summary    = "summary"
)

// Story is something written about a ball or an innings, ready to send.
type Story struct {
	ID   int64 // goes up with every story, but can skip numbers
	Seq  int   // the ball it is about
	Kind string
	Body json.RawMessage
}

// lockStories waits until no story of this match is being saved, and keeps others out until the
// transaction ends.
const lockStories = `select pg_advisory_xact_lock('stories'::regclass::oid::int, hashtext($1))`

// AddStory saves a story, unless there is one of that kind for that ball already. Like chat
// messages, the stories of one match are saved one at a time, so that "everything after id
// 7" can never miss a 6 that was still being saved.
func (s *Store) AddStory(ctx context.Context, matchID string, seq int, kind string, body any) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	batch := &pgx.Batch{} // sent together, these run as one transaction
	batch.Queue(lockStories, matchID)
	batch.Queue(`insert into stories (match_id, seq, kind, body) values ($1, $2, $3, $4)
		on conflict (match_id, seq, kind) do nothing`, matchID, seq, kind, body)
	return s.pool.SendBatch(ctx, batch).Close()
}

func (s *Store) stories(ctx context.Context, query string, args ...any) ([]Story, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Story])
}

// StoriesAfter returns the stories that follow id, oldest first.
func (s *Store) StoriesAfter(ctx context.Context, matchID string, id int64, limit int) ([]Story, error) {
	return s.stories(ctx, `select id, seq, kind, body from stories where match_id = $1 and id > $2 order by id limit $3`, matchID, id, limit)
}

// LatestStories returns the newest stories, oldest first.
func (s *Store) LatestStories(ctx context.Context, matchID string, limit int) ([]Story, error) {
	return s.stories(ctx, `
		select * from (select id, seq, kind, body from stories where match_id = $1 order by id desc limit $2) as latest
		order by id`, matchID, limit)
}

// BallsWithoutStory returns the balls after seq that have no commentary yet or, for a
// summary, those that ended an innings that has none.
func (s *Store) BallsWithoutStory(ctx context.Context, matchID string, seq int, kind string) ([]cricket.Ball, error) {
	return s.balls(ctx, `
		where match_id = $1 and seq > $2 and (ends_innings or $3 = 'commentary')
		  and not exists (select 1 from stories s where s.match_id = balls.match_id and s.seq = balls.seq and s.kind = $3)
		order by seq`, matchID, seq, kind)
}

// Loop returns the balls of one repeat of the match, up to and including seq.
func (s *Store) Loop(ctx context.Context, matchID string, loop, seq int) ([]cricket.Ball, error) {
	return s.balls(ctx, `where match_id = $1 and loop = $2 and seq <= $3 order by seq`, matchID, loop, seq)
}
