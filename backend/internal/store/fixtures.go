package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// The phases of a match.
const (
	Upcoming = "upcoming"
	Live     = "live"
	Paused   = "paused"
	Finished = "finished"
)

// Who decides what happens on each ball.
const (
	Auto   = "auto"   // the simulator
	Manual = "manual" // a person who scores
)

var (
	ErrNoMatch   = errors.New("no such match")
	ErrTaken     = errors.New("there is a match with that id")
	ErrMovedOn   = errors.New("the match has moved on")
	ErrNothing   = errors.New("no ball has been bowled")
	ErrNoVersion = errors.New("somebody else has changed the match")
)

// Fixture is a match with everything staff can set about it. It is never changed after it
// is read, so it can be shared.
type Fixture struct {
	cricket.Match
	Phase      string
	Shown      bool // false: only staff see it, and nothing is played
	Scoring    string
	Repeats    bool          // a new match starts when one ends
	Interval   time.Duration // between balls; 0 is the server's own
	Conditions cricket.Conditions
	StartsAt   *time.Time
	Note       string // from staff to the fans
	Version    int    // goes up with every change to anything above
	ResetSeq   int    // fans who last saw a ball before this one need the whole scoreboard
	LastSeq    int
}

// Playing says whether balls may be bowled now.
func (f *Fixture) Playing() bool { return f.Shown && f.Phase == Live }

// Over says whether this was the last ball of a match that is not played again.
func (f *Fixture) Over(s *cricket.State) bool { return s.Result != "" && !f.Repeats }

const selectFixture = `
	select id, title, venue, overs, teams, phase, shown, scoring, repeats, coalesce(interval_ms, 0), pitch, favourite,
	       starts_at, note, version, reset_seq, last_seq
	from matches `

func scanFixture(row pgx.CollectableRow) (*Fixture, error) {
	f, ms := &Fixture{}, 0
	err := row.Scan(&f.ID, &f.Title, &f.Venue, &f.Overs, &f.Teams, &f.Phase, &f.Shown, &f.Scoring, &f.Repeats, &ms,
		&f.Conditions.Pitch, &f.Conditions.Favourite, &f.StartsAt, &f.Note, &f.Version, &f.ResetSeq, &f.LastSeq)
	f.Interval = time.Duration(ms) * time.Millisecond
	return f, err
}

func fixture(ctx context.Context, tx pgx.Tx, id, lock string) (*Fixture, []cricket.Ball, error) {
	rows, err := tx.Query(ctx, selectFixture+`where id = $1 `+lock, id)
	if err != nil {
		return nil, nil, err
	}
	f, err := pgx.CollectExactlyOneRow(rows, scanFixture)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, ErrNoMatch
	}
	if err != nil {
		return nil, nil, err
	}
	balls, err := readBalls(ctx, tx, currentLoop, id)
	return f, balls, err
}

// Fixture returns a match and the balls of its current repeat, both from the same moment.
// They are everything needed to rebuild the scoreboard.
func (s *Store) Fixture(ctx context.Context, id string) (f *Fixture, balls []cricket.Ball, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err = pgx.BeginTxFunc(ctx, s.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		f, balls, err = fixture(ctx, tx, id, "")
		return err
	})
	return f, balls, err
}

// Version is how far a server has to have read to be up to date.
type Version struct {
	ID      string
	Version int
}

// Versions starts the matches whose time has come and returns the version of every match,
// the demo first and then the oldest first.
func (s *Store) Versions(ctx context.Context) ([]Version, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	batch := &pgx.Batch{}
	batch.Queue(`update matches set phase = 'live', version = version + 1 where phase = 'upcoming' and shown and starts_at <= now()`)
	batch.Queue(`select id, version from matches order by id <> $1, created_at, id`, cricket.DemoID)
	results := s.pool.SendBatch(ctx, batch)
	defer results.Close()
	if _, err := results.Exec(); err != nil {
		return nil, err
	}
	rows, err := results.Query()
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Version])
}

func milliseconds(f *Fixture) *int64 {
	if f.Interval == 0 {
		return nil
	}
	ms := f.Interval.Milliseconds()
	return &ms
}

// AddMatch adds a match, or returns ErrTaken if there is one with that id.
func (s *Store) AddMatch(ctx context.Context, f *Fixture) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, lockRoster); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
			insert into matches (id, title, venue, overs, teams, phase, shown, scoring, repeats, interval_ms, pitch, favourite, starts_at, note)
			values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
			f.ID, f.Title, f.Venue, f.Overs, f.Teams, f.Phase, f.Shown, f.Scoring, f.Repeats, milliseconds(f),
			f.Conditions.Pitch, f.Conditions.Favourite, f.StartsAt, f.Note); err != nil {
			return err
		}
		if err := linkPlayers(ctx, tx, nil, &f.Match); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `update matches set teams = $2 where id = $1`, f.ID, f.Teams)
		return err
	})
	if refused, ok := errors.AsType[*pgconn.PgError](err); ok && refused.Code == uniqueViolation {
		return ErrTaken
	}
	return err
}

// EditMatch changes a match. change gets a copy to work on, and the balls of the current
// repeat; no ball can be saved while it decides. If it returns an error nothing is changed.
// (The lock is one that lets fans go on predicting and chatting: those only need the match to
// exist.)
func (s *Store) EditMatch(ctx context.Context, id string, change func(f *Fixture, balls []cricket.Ball) error) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, lockRoster); err != nil {
			return err
		}
		return editMatch(ctx, tx, id, change)
	})
}

// editMatch needs lockRoster.
func editMatch(ctx context.Context, tx pgx.Tx, id string, change func(f *Fixture, balls []cricket.Ball) error) error {
	was, balls, err := fixture(ctx, tx, id, "for no key update")
	if err != nil {
		return err
	}
	f := *was
	for i := range f.Teams { // the copy must not share the players
		f.Teams[i].Players = append([]cricket.Player{}, was.Teams[i].Players...)
	}
	if err := change(&f, balls); err != nil {
		return err
	}
	if err := linkPlayers(ctx, tx, &was.Match, &f.Match); err != nil {
		return err
	}
	if !f.SameScoreboard(&was.Match) {
		// Fans work out the scoreboard by themselves, ball by ball, from the names and overs
		// they were sent. So this takes a number of its own in the sequence, and whoever has
		// not seen that number is sent everything again.
		f.LastSeq++
		f.ResetSeq = f.LastSeq
	}
	_, err = tx.Exec(ctx, `
			update matches set title = $2, venue = $3, overs = $4, teams = $5, phase = $6, shown = $7, scoring = $8, repeats = $9,
			  interval_ms = $10, pitch = $11, favourite = $12, starts_at = $13, note = $14, last_seq = $15, reset_seq = $16, version = version + 1
			where id = $1`,
		id, f.Title, f.Venue, f.Overs, f.Teams, f.Phase, f.Shown, f.Scoring, f.Repeats, milliseconds(&f),
		f.Conditions.Pitch, f.Conditions.Favourite, f.StartsAt, f.Note, f.LastSeq, f.ResetSeq)
	if err != nil {
		return err
	}
	if err := renewScores(ctx, tx, &f, balls); err != nil {
		return err
	}
	if err := editFives(ctx, tx, &was.Match, &f.Match); err != nil || f.Overs >= was.Overs {
		return err
	}
	// Overs that are not going to be played after all.
	if _, err := tx.Exec(ctx, closePredictions, id); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `update predictions set points = 0 where match_id = $1 and over > $2 and points is null`, id, f.Overs)
	return err
}

// UndoBall takes back the last ball, as if it had never been bowled, together with the points
// it gave and what was written about it. seq is the last thing the scorer saw; if there is
// something newer it returns ErrMovedOn. The number of the ball is not used again.
func (s *Store) UndoBall(ctx context.Context, id string, seq int) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		f, _, err := fixture(ctx, tx, id, "for no key update")
		if err != nil {
			return err
		}
		if f.LastSeq != seq {
			return ErrMovedOn
		}
		if _, err := tx.Exec(ctx, closePredictions, id); err != nil {
			return err
		}
		// A line about this ball may be on its way.
		if _, err := tx.Exec(ctx, lockStories, id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `delete from stories where match_id = $1 and seq = (select max(seq) from balls where match_id = $1)`, id); err != nil {
			return err
		}
		var loop, innings, over int
		err = tx.QueryRow(ctx, `
			delete from balls where match_id = $1 and seq = (select max(seq) from balls where match_id = $1)
			returning loop, innings, over`, id).Scan(&loop, &innings, &over)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNothing
		}
		if err != nil {
			return err
		}
		// If the ball ended its over or the innings, those predictions are open again.
		if _, err := tx.Exec(ctx, `
			update predictions set runs = null, points = null
			where match_id = $1 and loop = $2 and innings = $3 and over >= $4`, id, loop, innings, over); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `update fives set points = null, rival_points = null where match_id = $1 and loop = $2`, id, loop); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, forgetScores, id, loop); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `
			update matches set last_seq = last_seq + 1, reset_seq = last_seq + 1, version = version + 1,
			  phase = case phase when 'finished' then 'live' else phase end
			where id = $1`, id)
		return err
	})
}

// DeleteMatch removes a match with everything that belongs to it.
func (s *Store) DeleteMatch(ctx context.Context, id string) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// Whoever wants to add something to the match has to wait for this lock, and then finds it gone.
		tag, err := tx.Exec(ctx, `select 1 from matches where id = $1 for update`, id)
		if err == nil && tag.RowsAffected() == 0 {
			err = ErrNoMatch
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, lockStories, id); err != nil { // they belong to a ball, so they do not wait for the other one
			return err
		}
		for _, table := range []string{"stories", "balls", "predictions", "fives", "scores", "chat_messages", "push_subscriptions"} {
			if _, err := tx.Exec(ctx, `delete from `+table+` where match_id = $1`, id); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `delete from matches where id = $1`, id)
		return err
	})
}
