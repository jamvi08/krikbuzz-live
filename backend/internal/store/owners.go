package store

import (
	"context"
	"errors"
	"slices"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/roster"
)

// Owner is somebody who looks after a team: its page, its players, and who of them plays.
type Owner struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

const foreignKeyViolation = "23503" // what Postgres calls "there is no such thing"

// Owners returns everybody who looks after a team, by name.
func (s *Store) Owners(ctx context.Context, teamID string) ([]Owner, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `
		select u.id::text, u.email, u.name from team_owners o join users u on u.id = o.user_id where o.team_id = $1 order by lower(u.name), u.id`, teamID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Owner])
}

// AddOwner has somebody look after a team. A fan gets the role for that.
func (s *Store) AddOwner(ctx context.Context, teamID, userID string) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `update users set role = case role when 'fan' then 'owner' else role end where id::text = $1 and role <> 'admin'`, userID)
		if err == nil && tag.RowsAffected() == 0 {
			err = ErrNoUser
		}
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `insert into team_owners (team_id, user_id) values ($1, $2::text::uuid) on conflict do nothing`, teamID, userID)
		return err
	})
	if refused, ok := errors.AsType[*pgconn.PgError](err); ok && refused.Code == foreignKeyViolation {
		return ErrNoTeam
	}
	return err
}

// RemoveOwner takes a team away from somebody. Without any team they are a fan again.
func (s *Store) RemoveOwner(ctx context.Context, teamID, userID string) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// Whoever gives or takes a team of theirs at the same moment waits for this.
		if _, err := tx.Exec(ctx, `select 1 from users where id::text = $1 for update`, userID); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `delete from team_owners where team_id = $1 and user_id::text = $2`, teamID, userID)
		if err == nil && tag.RowsAffected() == 0 {
			err = ErrNoUser
		}
		if err != nil {
			return err
		}
		return retireOwners(ctx, tx)
	})
}

// retireOwners makes owners without a team into fans.
func retireOwners(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `update users set role = 'fan' where role = 'owner' and not exists (select 1 from team_owners where user_id = users.id)`)
	return err
}

// TeamsOf returns the ids of the teams that somebody looks after.
func (s *Store) TeamsOf(ctx context.Context, userID string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `select team_id from team_owners where user_id::text = $1`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// OwnsPlayer says whether a player is in a team that somebody looks after.
func (s *Store) OwnsPlayer(ctx context.Context, userID, playerID string) (own bool, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err = s.pool.QueryRow(ctx, `
		select exists (select 1 from team_owners o join players p on p.team_id = o.team_id where o.user_id::text = $1 and p.id = $2)`,
		userID, playerID).Scan(&own)
	return own, err
}

// TeamMatch is a match that a team plays now or will play.
type TeamMatch struct {
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	Phase    string   `json:"phase"`
	StartsAt *string  `json:"startsAt"`
	Players  []string `json:"players"` // the ids of those who play for the team in it, as they bat
}

// Result is a match that a team has played here.
type Result struct {
	At      string `json:"at"`
	Title   string `json:"title"`
	Against string `json:"against"`
	Result  string `json:"result"`
}

// Record is what the matches of a team add up to. The rest were tied or ended early.
type Record struct {
	Played int `json:"played"`
	Won    int `json:"won"`
	Lost   int `json:"lost"`
}

// TeamPage is all there is about a team.
type TeamPage struct {
	Team    roster.Team
	Matches []TeamMatch
	Results []Result // the latest first
	Record  Record
}

const resultsPerPage = 8

// TeamPage returns the page of a team.
func (s *Store) TeamPage(ctx context.Context, id string) (page *TeamPage, err error) {
	page = &TeamPage{Matches: []TeamMatch{}, Results: []Result{}}
	err = s.read(ctx, func(tx pgx.Tx) error {
		list, err := teams(ctx, tx, id)
		if err != nil {
			return err
		}
		if len(list) == 0 {
			return ErrNoTeam
		}
		page.Team = list[0]
		own := page.Team.IDs()
		rows, err := tx.Query(ctx, selectFixture+`where shown and phase <> 'finished' and exists (
			select 1 from jsonb_path_query(teams, '$[*].players[*].id') p where p #>> '{}' = any($1)) order by starts_at, created_at, id`, own)
		if err != nil {
			return err
		}
		matches, err := pgx.CollectRows(rows, scanFixture)
		if err != nil {
			return err
		}
		for _, f := range matches {
			side := sideOf(f, own)
			if side < 0 {
				continue
			}
			m := TeamMatch{ID: f.ID, Title: f.Title, Phase: f.Phase, Players: idsIn(&f.Teams[side])}
			if f.StartsAt != nil {
				at := cricket.Timestamp(*f.StartsAt)
				m.StartsAt = &at
			}
			page.Matches = append(page.Matches, m)
		}

		// Half a side has to be from this team, or it was a match of somebody who moved here.
		rows, err = tx.Query(ctx, `
			with played as (
			  select s.played_at, s.title, s.against, s.result, s.result like '% won %' as decided, starts_with(s.result, s.against || ' won ') as lost
			  from scores s join players p on p.id = s.player_id where p.team_id = $1 and s.match_id is not null
			  group by s.match_id, s.loop, s.played_at, s.title, s.against, s.result having count(*) >= 5
			)
			select to_char(played_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), title, against, result,
			  count(*) over (), count(*) filter (where decided and not lost) over (), count(*) filter (where lost) over ()
			from played order by played_at desc limit $2`, id, resultsPerPage)
		if err != nil {
			return err
		}
		page.Results, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (r Result, err error) {
			return r, row.Scan(&r.At, &r.Title, &r.Against, &r.Result, &page.Record.Played, &page.Record.Won, &page.Record.Lost)
		})
		return err
	})
	return page, err
}

func idsIn(t *cricket.Team) []string {
	ids := make([]string, len(t.Players))
	for i, p := range t.Players {
		ids[i] = p.ID
	}
	return ids
}

// sideOf returns which side of a match these players are, or -1 if it is not clear, such as
// when a team plays against itself.
func sideOf(f *Fixture, own []string) int {
	count := [2]int{}
	for i := range f.Teams {
		for _, id := range idsIn(&f.Teams[i]) {
			if slices.Contains(own, id) {
				count[i]++
			}
		}
	}
	switch {
	case count[0] > count[1]:
		return 0
	case count[1] > count[0]:
		return 1
	}
	return -1
}

// SetLineup has the players who are marked as playing play in a match that has not started.
func (s *Store) SetLineup(ctx context.Context, teamID, matchID string) error {
	return s.changeRoster(ctx, func(ctx context.Context, tx pgx.Tx) error {
		list, err := teams(ctx, tx, teamID)
		if err != nil {
			return err
		}
		if len(list) == 0 {
			return ErrNoTeam
		}
		return editMatch(ctx, tx, matchID, func(f *Fixture, balls []cricket.Ball) error {
			side := sideOf(f, list[0].IDs())
			switch {
			case !f.Shown || side < 0: // nobody has told them about it
				return ErrNoMatch
			case f.Phase != Upcoming || len(balls) > 0:
				return cricket.Refused("This match has started, so its players are set.")
			}
			eleven := []cricket.Player{}
			for _, p := range list[0].Players {
				if p.Playing {
					eleven = append(eleven, cricket.Player{ID: p.ID, Name: p.Name, Role: p.Role, Bowls: p.Bowls})
				}
			}
			f.Teams[side].Players = eleven
			return f.Check()
		})
	})
}
