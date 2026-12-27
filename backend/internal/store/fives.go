package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

var ErrHasFive = errors.New("this fan already has a five for that match")

// Five is what a fan plays with in one repeat of a match.
type Five struct {
	cricket.OverID // the first over that counts
	cricket.Five
	Rival cricket.Five
	// Points are only set once the match is over.
	Points, RivalPoints *float64
}

// AddFive saves a five, unless the over it counts from has started or the fan already has one.
func (s *Store) AddFive(ctx context.Context, matchID, userID string, f *Five) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	// The same lock as for a prediction: no ball can come in between.
	batch := &pgx.Batch{}
	batch.Queue(sharePredictions, matchID)
	batch.Queue(`
		insert into fives (match_id, user_id, loop, innings, over, players, captain, vice, rival, rival_captain, rival_vice)
		select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
		where not exists (
		  select 1 from balls where match_id = $1
		    and seq = (select max(seq) from balls where match_id = $1)
		    and (loop, innings, over) >= ($3::int, $4::smallint, $5::smallint))`,
		matchID, userID, f.Loop, f.Innings, f.Over, f.Players, f.Captain, f.Vice, f.Rival.Players, f.Rival.Captain, f.Rival.Vice)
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
		return ErrHasFive
	}
	if err == nil && tag.RowsAffected() == 0 {
		return ErrOverStarted
	}
	return err
}

// FivesBy returns the last two fives of a fan, the newest first: one that is being played or
// waits for its match, and how the one before that did.
func (s *Store) FivesBy(ctx context.Context, matchID, userID string) ([]Five, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `
		select loop, innings, over, players, captain, vice, rival, rival_captain, rival_vice, points, rival_points
		from fives where match_id = $1 and user_id = $2 order by loop desc limit 2`, matchID, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (f Five, err error) {
		err = row.Scan(&f.Loop, &f.Innings, &f.Over, &f.Players, &f.Captain, &f.Vice,
			&f.Rival.Players, &f.Rival.Captain, &f.Rival.Vice, &f.Points, &f.RivalPoints)
		return f, err
	})
}

// worthOf puts what the players have earned into a table, and earned adds that up for the
// five in the columns with this prefix. The arrays are $3 to $6.
const worthOf = `worth as (select * from unnest($3::int[], $4::int[], $5::text[], $6::int[]) as w(innings, over, player, points))`

func earned(players, captain, vice string) string {
	return `(select coalesce(sum(w.points * case w.player when f.` + captain + ` then 2 when f.` + vice + ` then 1.5 else 1 end), 0)::float8
		from worth w where w.innings = f.innings and w.over = f.over and w.player = any(f.` + players + `))`
}

// FiveStanding is one line of the table of all fives. Equal points share a rank.
type FiveStanding struct {
	Rank    int     `json:"rank"`
	UserID  string  `json:"userId"`
	Name    string  `json:"name"`
	Points  float64 `json:"points"`
	Captain string  `json:"captain"`
}

// Level is how many fives have exactly this many points.
type Level struct {
	Points float64
	Count  int
}

// FiveTable adds up all fives of one repeat of a match: the best of them, and how many there
// are on each level, the highest first.
func (s *Store) FiveTable(ctx context.Context, matchID string, loop int, w cricket.Worth, limit int) (top []FiveStanding, levels []Level, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `
		with `+worthOf+`, totals as (
		  select f.user_id, f.created_at, `+earned("players", "captain", "vice")+` as points
		  from fives f where f.match_id = $1 and f.loop = $2)
		select points, count(*)::int, (array_agg(user_id::text order by created_at, user_id))[1:$7]
		from totals group by points order by points desc`,
		matchID, loop, w.Innings, w.Over, w.Player, w.Points, limit)
	if err != nil {
		return nil, nil, err
	}
	top = []FiveStanding{}
	var level Level
	var users []string
	ahead := 0
	if _, err := pgx.ForEachRow(rows, []any{&level.Points, &level.Count, &users}, func() error {
		for _, id := range users {
			if len(top) < limit {
				top = append(top, FiveStanding{Rank: ahead + 1, UserID: id, Points: level.Points})
			}
		}
		ahead += level.Count
		levels = append(levels, level)
		return nil
	}); err != nil || len(top) == 0 {
		return top, levels, err
	}
	ids := make([]string, len(top))
	for i, line := range top {
		ids[i] = line.UserID
	}
	rows, err = s.pool.Query(ctx, `
		select f.user_id::text, u.name, f.captain from fives f join users u on u.id = f.user_id
		where f.match_id = $1 and f.loop = $2 and f.user_id = any($3::uuid[])`, matchID, loop, ids)
	if err != nil {
		return nil, nil, err
	}
	var id, name, captain string
	_, err = pgx.ForEachRow(rows, []any{&id, &name, &captain}, func() error {
		for i := range top {
			if top[i].UserID == id {
				top[i].Name, top[i].Captain = name, captain
			}
		}
		return nil
	})
	return top, levels, err
}

// FiveWinner is the best five of a match that is over.
type FiveWinner struct {
	Loop   int     `json:"loop"`
	Name   string  `json:"name"`
	Points float64 `json:"points"`
}

// BestFive returns the winner of a repeat that is over, or nil if nobody played.
func (s *Store) BestFive(ctx context.Context, matchID string, loop int) (*FiveWinner, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `
		select f.loop, u.name, f.points from fives f join users u on u.id = f.user_id
		where f.match_id = $1 and f.loop = $2 and f.points is not null order by f.points desc, f.created_at limit 1`, matchID, loop)
	if err != nil {
		return nil, err
	}
	winner, err := pgx.CollectExactlyOneRow(rows, pgx.RowToAddrOfStructByPos[FiveWinner])
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return winner, err
}

// FinalPlace is where some points put a five in a match that is over, and how many played.
func (s *Store) FinalPlace(ctx context.Context, matchID string, loop int, points float64) (rank, of int, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err = s.pool.QueryRow(ctx, `
		select 1 + count(*) filter (where points > $3), count(*) from fives
		where match_id = $1 and loop = $2 and points is not null`, matchID, loop, points).Scan(&rank, &of)
	return rank, of, err
}

// finishFives writes down what every five has earned. It is part of saving the ball that ends
// the match.
func finishFives(ctx context.Context, tx pgx.Tx, f *Fixture, after *cricket.State) error {
	if f.Repeats {
		// Some were waiting for an over that never came. They play in the next match instead.
		if _, err := tx.Exec(ctx, `
			update fives f set loop = loop + 1, innings = 1, over = 1
			where match_id = $1 and loop = $2 and (innings, over) > ($3::smallint, $4::smallint)
			  and not exists (select 1 from fives n where n.match_id = f.match_id and n.loop = f.loop + 1 and n.user_id = f.user_id)`,
			after.MatchID, after.Loop, after.Current().Number, after.Current().Over.Number); err != nil {
			return err
		}
	}
	w := after.Worth(&f.Match)
	_, err := tx.Exec(ctx, `
		with `+worthOf+`
		update fives f set points = `+earned("players", "captain", "vice")+`,
		  rival_points = `+earned("rival", "rival_captain", "rival_vice")+`
		where f.match_id = $1 and f.loop = $2`,
		after.MatchID, after.Loop, w.Innings, w.Over, w.Player, w.Points)
	return err
}

// editFives keeps the fives in step with a match that staff have changed.
func editFives(ctx context.Context, tx pgx.Tx, was, now *cricket.Match) error {
	// Overs that are not going to be played after all: count from the second innings instead.
	if now.Overs < was.Overs {
		if _, err := tx.Exec(ctx, `
			update fives set innings = 2, over = 1
			where match_id = $1 and points is null and innings = 1 and over > $2`, now.ID, now.Overs); err != nil {
			return err
		}
	}
	// A player with another name in the same place is still the same pick.
	batch := &pgx.Batch{}
	for t := range was.Teams {
		for i, p := range was.Teams[t].Players {
			if i >= len(now.Teams[t].Players) {
				break
			}
			if name := now.Teams[t].Players[i].Name; !now.Has(p.Name) && !was.Has(name) {
				batch.Queue(`
					update fives set players = array_replace(players, $2, $3), rival = array_replace(rival, $2, $3),
					  captain = case captain when $2 then $3 else captain end, vice = case vice when $2 then $3 else vice end,
					  rival_captain = case rival_captain when $2 then $3 else rival_captain end,
					  rival_vice = case rival_vice when $2 then $3 else rival_vice end
					where match_id = $1 and points is null`, now.ID, p.Name, name)
			}
		}
	}
	if batch.Len() == 0 {
		return nil
	}
	return tx.SendBatch(ctx, batch).Close()
}

// PastBalls returns the balls of up to five repeats that came before this one.
func (s *Store) PastBalls(ctx context.Context, matchID string, loop int) ([]cricket.Ball, error) {
	return s.balls(ctx, `where match_id = $1 and loop between $2 - 5 and $2 - 1 order by seq`, matchID, loop)
}
