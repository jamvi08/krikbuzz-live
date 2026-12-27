package store

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/roster"
)

var (
	ErrNoPlayer  = errors.New("no such player")
	ErrNoTeam    = errors.New("no such team")
	ErrNameTaken = errors.New("that name is taken")
)

// One change to the teams and players at a time. Whoever also needs a match locks that after this.
const lockRoster = `select pg_advisory_xact_lock(727003)`

const selectPlayers = `
	select id, team_id, name, role, bowls, coalesce(photo, ''), shirt, coalesce(to_char(born, 'YYYY-MM-DD'), ''), home, bats, style, about, facts, playing
	from players `

func scanPlayer(row pgx.CollectableRow) (p roster.Player, err error) {
	err = row.Scan(&p.ID, &p.TeamID, &p.Name, &p.Role, &p.Bowls, &p.Photo, &p.Shirt, &p.Born, &p.Home, &p.Bats, &p.Style, &p.About, &p.Facts, &p.Playing)
	return p, err
}

func (s *Store) read(ctx context.Context, do func(tx pgx.Tx) error) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginTxFunc(ctx, s.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, do)
}

// changeRoster runs a change to teams and players.
func (s *Store) changeRoster(ctx context.Context, do func(ctx context.Context, tx pgx.Tx) error) error {
	ctx, cancel := context.WithTimeout(ctx, 2*queryTimeout)
	defer cancel()
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, lockRoster); err != nil {
			return err
		}
		return do(ctx, tx)
	})
	if refused, ok := errors.AsType[*pgconn.PgError](err); ok && refused.Code == uniqueViolation {
		return ErrNameTaken
	}
	return err
}

// teams returns the teams with these ids or, without any, all of them.
func teams(ctx context.Context, tx pgx.Tx, ids ...string) ([]roster.Team, error) {
	rows, err := tx.Query(ctx, `
		select id, name, short, coalesce(photo, ''), about, ground, city, coach, founded, coalesce(captain, ''), facts
		from teams where $1::text[] is null or id = any($1) order by created_at, name`, ids)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (roster.Team, error) {
		d := &roster.Details{}
		t := roster.Team{Players: []roster.Player{}, Details: d}
		return t, row.Scan(&t.ID, &t.Name, &t.Short, &t.Photo, &d.About, &d.Ground, &d.City, &d.Coach, &d.Founded, &d.Captain, &d.Facts)
	})
	if err != nil {
		return nil, err
	}
	if rows, err = tx.Query(ctx, selectPlayers+`where $1::text[] is null or team_id = any($1) order by position, id`, ids); err != nil {
		return nil, err
	}
	players, err := pgx.CollectRows(rows, scanPlayer)
	at := map[string]*roster.Team{}
	for i := range list {
		at[list[i].ID] = &list[i]
	}
	for _, p := range players {
		at[p.TeamID].Players = append(at[p.TeamID].Players, p)
	}
	return list, err
}

// Teams returns all teams with their players, in the order they bat.
func (s *Store) Teams(ctx context.Context) (list []roster.Team, err error) {
	err = s.read(ctx, func(tx pgx.Tx) error {
		list, err = teams(ctx, tx)
		return err
	})
	return list, err
}

// Career is what the matches of a player add up to.
type Career struct {
	Matches  int  `json:"matches"`
	Innings  int  `json:"innings"` // with the bat
	NotOut   int  `json:"notOut"`
	Runs     int  `json:"runs"`
	Best     int  `json:"best"`
	BestOut  bool `json:"bestOut"` // false: not out
	Fifties  int  `json:"fifties"`
	Hundreds int  `json:"hundreds"`
	Fours    int  `json:"fours"`
	Sixes    int  `json:"sixes"`
	// Counted and Faced are the runs of the innings in which somebody counted the balls, and those balls.
	Counted int `json:"counted"`
	Faced   int `json:"faced"`

	Bowled       int `json:"bowled"` // legal balls
	Spells       int `json:"spells"` // matches in which they bowled
	Maidens      int `json:"maidens"`
	Conceded     int `json:"conceded"`
	Wickets      int `json:"wickets"`
	BestWickets  int `json:"bestWickets"`
	BestConceded int `json:"bestConceded"`

	Catches   int `json:"catches"`
	Stumpings int `json:"stumpings"`
	RunOuts   int `json:"runOuts"`
}

const selectCareer = `
	select count(*), count(runs), count(runs) filter (where how_out = ''), coalesce(sum(runs), 0),
	  coalesce(max(runs), 0), coalesce((array_agg(how_out <> '' order by runs desc, how_out <> '') filter (where runs is not null))[1], true),
	  count(*) filter (where runs between 50 and 99), count(*) filter (where runs >= 100), coalesce(sum(fours), 0), coalesce(sum(sixes), 0),
	  coalesce(sum(runs) filter (where balls is not null), 0), coalesce(sum(balls), 0),
	  coalesce(sum(bowled), 0), count(bowled), coalesce(sum(maidens), 0), coalesce(sum(conceded), 0), coalesce(sum(wickets), 0),
	  coalesce(max(wickets), 0), coalesce((array_agg(conceded order by wickets desc, conceded) filter (where bowled is not null))[1], 0),
	  coalesce(sum(catches), 0), coalesce(sum(stumpings), 0), coalesce(sum(run_outs), 0)
	from scores where player_id = $1`

const scoreFields = `
	s.id, coalesce(s.match_id, ''), to_char(s.played_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), s.title, s.against, s.result,
	s.runs, s.balls, s.fours, s.sixes, s.how_out, s.bowled, s.maidens, s.conceded, s.wickets, s.catches, s.stumpings, s.run_outs `

func scoreInto(s *roster.Score) []any {
	return []any{&s.ID, &s.MatchID, &s.At, &s.Title, &s.Against, &s.Result, &s.Runs, &s.Balls, &s.Fours, &s.Sixes, &s.Out,
		&s.Bowled, &s.Maidens, &s.Conceded, &s.Wickets, &s.Catches, &s.Stumpings, &s.RunOuts}
}

// Profile is the page of a player.
type Profile struct {
	Player roster.Player  `json:"player"`
	Team   roster.Team    `json:"team"` // without its players
	Career Career         `json:"career"`
	Scores []roster.Score `json:"scores"` // the latest first
	More   bool           `json:"more"`   // there are older ones
}

const scoresPerPage = 20

func scores(ctx context.Context, tx asked, playerID string, before int64) ([]roster.Score, bool, error) {
	rows, err := tx.Query(ctx, `select `+scoreFields+`from scores s
		where player_id = $1 and ($2::bigint = 0 or (played_at, id) < (select played_at, id from scores where id = $2 and player_id = $1))
		order by played_at desc, id desc limit $3`, playerID, before, scoresPerPage+1)
	if err != nil {
		return nil, false, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (s roster.Score, err error) { return s, row.Scan(scoreInto(&s)...) })
	if len(list) > scoresPerPage {
		return list[:scoresPerPage], true, err
	}
	return list, false, err
}

// Profile returns the page of a player.
func (s *Store) Profile(ctx context.Context, id string) (p *Profile, err error) {
	p = &Profile{}
	err = s.read(ctx, func(tx pgx.Tx) error {
		if p.Player, err = player(ctx, tx, id); err != nil {
			return err
		}
		t := &p.Team
		if err := tx.QueryRow(ctx, `select id, name, short, coalesce(photo, '') from teams where id = $1`, p.Player.TeamID).Scan(&t.ID, &t.Name, &t.Short, &t.Photo); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, selectCareer, id)
		if err != nil {
			return err
		}
		if p.Career, err = pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[Career]); err != nil {
			return err
		}
		p.Scores, p.More, err = scores(ctx, tx, id, 0)
		return err
	})
	return p, err
}

// OlderScores returns what comes after the score with the id before on the page of a player.
func (s *Store) OlderScores(ctx context.Context, playerID string, before int64) ([]roster.Score, bool, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return scores(ctx, s.pool, playerID, before)
}

func player(ctx context.Context, tx pgx.Tx, id string) (roster.Player, error) {
	rows, err := tx.Query(ctx, selectPlayers+`where id = $1`, id)
	if err != nil {
		return roster.Player{}, err
	}
	p, err := pgx.CollectExactlyOneRow(rows, scanPlayer)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrNoPlayer
	}
	return p, err
}

// UploadedScores returns the scores that came from files, for one player or, without an id, for all.
func (s *Store) UploadedScores(ctx context.Context, playerID string) ([]roster.ScoreLine, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `
		select p.name, t.name, `+scoreFields+`from scores s join players p on p.id = s.player_id join teams t on t.id = p.team_id
		where s.match_id is null and ($1 = '' or s.player_id = $1) order by s.played_at desc, s.id desc limit 5000`, playerID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (l roster.ScoreLine, err error) {
		return l, row.Scan(append([]any{&l.Player, &l.Team}, scoreInto(&l.Score)...)...)
	})
}

// DeleteScore removes a score that came from a file. Those of our own matches stay as they were played.
func (s *Store) DeleteScore(ctx context.Context, playerID string, id int64) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	_, err := s.pool.Exec(ctx, `delete from scores where id = $1 and player_id = $2 and match_id is null`, id, playerID)
	return err
}

// freeID finds an address for something new: its name or, if that is taken, a longer one.
func freeID(ctx context.Context, tx pgx.Tx, table, name string) (string, error) {
	id := roster.Slug(name)
	for {
		var taken bool
		if err := tx.QueryRow(ctx, `select exists (select 1 from `+table+` where id = $1)`, id).Scan(&taken); err != nil || !taken {
			return id, err
		}
		id = roster.Slug(name) + "-" + strings.ToLower(rand.Text()[:4])
	}
}

// AddTeam adds a team without players and returns its id.
func (s *Store) AddTeam(ctx context.Context, t roster.Team) (id string, err error) {
	err = s.changeRoster(ctx, func(ctx context.Context, tx pgx.Tx) error {
		var count int
		if err := tx.QueryRow(ctx, `select count(*) from teams`).Scan(&count); err != nil {
			return err
		}
		if count >= roster.MaxTeams {
			return tooManyTeams
		}
		id, err = addTeam(ctx, tx, t.Name, t.Short)
		return err
	})
	return id, err
}

var tooManyTeams = cricket.Refused(fmt.Sprintf("There can be %d teams. Delete one you no longer need.", roster.MaxTeams))

func addTeam(ctx context.Context, tx pgx.Tx, name, short string) (string, error) {
	id, err := freeID(ctx, tx, "teams", name)
	if err == nil {
		_, err = tx.Exec(ctx, `insert into teams (id, name, short) values ($1, $2, $3)`, id, name, short)
	}
	return id, err
}

// Eleven says who bats when, and who plays. What is nil stays as it is.
type Eleven struct{ Order, Playing []string }

// EditTeam gives a team other names, also in the matches it plays, and other details, if there
// are any. It returns the ids of the matches that have changed.
func (s *Store) EditTeam(ctx context.Context, t roster.Team, e Eleven) (changed []string, err error) {
	err = s.changeRoster(ctx, func(ctx context.Context, tx pgx.Tx) error {
		var name, short string
		err := tx.QueryRow(ctx, `select name, short from teams where id = $1`, t.ID).Scan(&name, &short)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNoTeam
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `update teams set name = $2, short = $3 where id = $1`, t.ID, t.Name, t.Short); err != nil {
			return err
		}
		if d := t.Details; d != nil {
			tag, err := tx.Exec(ctx, `
				update teams set about = $2, ground = $3, city = $4, coach = $5, founded = $6, captain = nullif($7, ''), facts = $8
				where id = $1 and ($7 = '' or exists (select 1 from players where id = $7 and team_id = $1))`,
				t.ID, d.About, d.Ground, d.City, d.Coach, d.Founded, d.Captain, d.Facts)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				return cricket.Refused("The captain has to be one of the players of the team.")
			}
		}
		if e.Playing != nil {
			var playing int
			if err := tx.QueryRow(ctx, `
				with set as (update players set playing = id = any($2) where team_id = $1 returning playing)
				select count(*) from set where playing`, t.ID, e.Playing).Scan(&playing); err != nil {
				return err
			}
			if playing > cricket.InAnEleven {
				return cricket.Refused("Eleven can play. Put somebody on the bench first.")
			}
		}
		if e.Order != nil {
			// Whoever is not in the list comes last.
			if _, err := tx.Exec(ctx, `
				update players p set position = n.position from (
				  select id, row_number() over (order by coalesce(array_position($2::text[], id), 1000), position, id) as position from players where team_id = $1
				) n where n.id = p.id and p.position <> n.position`, t.ID, e.Order); err != nil {
				return err
			}
		}
		if name == t.Name && short == t.Short {
			return nil
		}
		rows, err := tx.Query(ctx, `select id from players where team_id = $1`, t.ID)
		if err != nil {
			return err
		}
		own, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		changed, err = editMatchesOf(ctx, tx, own, func(f *Fixture, _ []cricket.Ball) error {
			for i := range f.Teams {
				// A side with a name of its own in this match, such as a second eleven, keeps that.
				side := &f.Teams[i]
				if side.Name != name || !slices.ContainsFunc(side.Players, func(p cricket.Player) bool { return slices.Contains(own, p.ID) }) {
					continue
				}
				side.Name, f.Title = t.Name, strings.ReplaceAll(f.Title, name, t.Name)
				if side.Short == short {
					side.Short = t.Short
				}
			}
			return nil
		})
		return err
	})
	return changed, err
}

// editMatchesOf changes every match in which one of these players plays, and returns the ids of
// those that are different now.
func editMatchesOf(ctx context.Context, tx pgx.Tx, players []string, change func(f *Fixture, balls []cricket.Ball) error) (changed []string, err error) {
	rows, err := tx.Query(ctx, `
		select id from matches where exists (
		  select 1 from jsonb_path_query(teams, '$[*].players[*].id') p where p #>> '{}' = any($1)) order by id`, players)
	if err != nil {
		return nil, err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		err := editMatch(ctx, tx, id, func(f *Fixture, balls []cricket.Ball) error {
			was := f.Match
			for i := range was.Teams {
				was.Teams[i].Players = slices.Clone(was.Teams[i].Players)
			}
			if err := change(f, balls); err != nil {
				return err
			}
			if f.SameScoreboard(&was) {
				return errSame
			}
			if err := f.Check(); err != nil {
				return cricket.Refused("That does not work in the match “" + was.Title + "”. " + err.Error())
			}
			return nil
		})
		if err == nil {
			changed = append(changed, id)
		} else if !errors.Is(err, errSame) {
			return nil, err
		}
	}
	return changed, nil
}

var errSame = errors.New("nothing to change")

// playing refuses if one of these players is in a match, which needs them.
func playing(ctx context.Context, tx pgx.Tx, players string, arg string) error {
	var name, title string
	err := tx.QueryRow(ctx, `
		select p.name, m.title from players p join matches m on jsonb_path_exists(m.teams, '$[*].players[*] ? (@.id == $id)', jsonb_build_object('id', p.id))
		where `+players+` order by p.position limit 1`, arg).Scan(&name, &title)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	return cmp.Or(err, error(cricket.Refused(fmt.Sprintf("%s is in the match “%s”. Whoever plays in a match can be changed, but not deleted.", name, title))))
}

// DeleteTeam removes a team with its players, unless they are in a match.
func (s *Store) DeleteTeam(ctx context.Context, id string) error {
	return s.changeRoster(ctx, func(ctx context.Context, tx pgx.Tx) error {
		if err := playing(ctx, tx, `p.team_id = $1`, id); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `delete from teams where id = $1`, id)
		if err == nil && tag.RowsAffected() == 0 {
			err = ErrNoTeam
		}
		return cmp.Or(err, sweepPhotos(ctx, tx), retireOwners(ctx, tx))
	})
}

// DeletePlayer removes a player and what they did in uploaded matches, unless they are in a match.
func (s *Store) DeletePlayer(ctx context.Context, id string) error {
	return s.changeRoster(ctx, func(ctx context.Context, tx pgx.Tx) error {
		if err := playing(ctx, tx, `p.id = $1`, id); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `delete from players where id = $1`, id)
		if err == nil && tag.RowsAffected() == 0 {
			err = ErrNoPlayer
		}
		return cmp.Or(err, sweepPhotos(ctx, tx))
	})
}

// inEleven says whether a new player plays: if there is a place, and only one wicket-keeper.
const inEleven = `(select count(*) < 11 and not ($4 = 'wk' and coalesce(bool_or(role = 'wk'), false)) from players where team_id = $2 and playing)`

const insertPlayer = `
	insert into players (id, team_id, position, name, role, bowls, shirt, born, home, bats, style, about, facts, playing)
	values ($1, $2, (select coalesce(max(position), 0) + 1 from players where team_id = $2), $3, $4, $5, $6, nullif($7, '')::date, $8, $9, $10, $11, $12, ` + inEleven + `)`

const updatePlayer = `
	update players set team_id = $2, name = $3, role = $4, bowls = $5, shirt = $6, born = nullif($7, '')::date, home = $8, bats = $9, style = $10, about = $11, facts = $12,
	  position = case team_id when $2 then position else (select coalesce(max(position), 0) + 1 from players where team_id = $2) end,
	  playing = case team_id when $2 then playing else ` + inEleven + ` end
	where id = $1`

func values(p *roster.Player) []any {
	return []any{p.ID, p.TeamID, p.Name, p.Role, p.Bowls, p.Shirt, p.Born, p.Home, p.Bats, p.Style, p.About, p.Facts}
}

func room(ctx context.Context, tx pgx.Tx, teamID string) error {
	var count int
	if err := tx.QueryRow(ctx, `select (select count(*) from players where team_id = teams.id) from teams where id = $1`, teamID).Scan(&count); errors.Is(err, pgx.ErrNoRows) {
		return ErrNoTeam
	} else if err != nil {
		return err
	}
	if count >= roster.MaxSquad {
		return cricket.Refused(fmt.Sprintf("A team can have %d players.", roster.MaxSquad))
	}
	return nil
}

// AddPlayer adds a player to the end of a team and returns their id.
func (s *Store) AddPlayer(ctx context.Context, p roster.Player) (id string, err error) {
	err = s.changeRoster(ctx, func(ctx context.Context, tx pgx.Tx) error {
		if err := room(ctx, tx, p.TeamID); err != nil {
			return err
		}
		if p.ID, err = freeID(ctx, tx, "players", p.Name); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, insertPlayer, values(&p)...)
		return err
	})
	return p.ID, err
}

// EditPlayer changes everything about a player but the photo. Another name also counts in the
// matches they play or have played here. Only with move they can go to another team. It returns
// the ids of the matches that have changed.
func (s *Store) EditPlayer(ctx context.Context, p roster.Player, move bool) (changed []string, err error) {
	err = s.changeRoster(ctx, func(ctx context.Context, tx pgx.Tx) error {
		was, err := player(ctx, tx, p.ID)
		if err != nil {
			return err
		}
		if p.TeamID != was.TeamID {
			if !move {
				return cricket.Refused("Only the admin can move a player to another team.")
			}
			if err := room(ctx, tx, p.TeamID); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `update teams set captain = null where captain = $1`, p.ID); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, updatePlayer, values(&p)...); err != nil || p.Name == was.Name {
			return err
		}
		changed, err = editMatchesOf(ctx, tx, []string{p.ID}, func(f *Fixture, balls []cricket.Ball) error {
			for i := range f.Teams {
				for j := range f.Teams[i].Players {
					if one := &f.Teams[i].Players[j]; one.ID == p.ID {
						old := one.Name
						one.Name = p.Name
						return renameInBalls(ctx, tx, f.ID, balls, old, p.Name)
					}
				}
			}
			return nil
		})
		return err
	})
	return changed, err
}

// renameInBalls gives a player another name in what has been played, as far back as anybody looks.
func renameInBalls(ctx context.Context, tx pgx.Tx, matchID string, balls []cricket.Ball, old, name string) error {
	for i := range balls {
		b := &balls[i]
		at := []*string{&b.Batter, &b.NonStriker, &b.Bowler}
		if b.Wicket != nil {
			at = append(at, &b.Wicket.Player, (*string)(&b.Wicket.Fielder))
		}
		for _, who := range at {
			if *who == old {
				*who = name
			}
		}
	}
	_, err := tx.Exec(ctx, `
		update balls set batter = case batter when $2 then $3 else batter end, non_striker = case non_striker when $2 then $3 else non_striker end,
		  bowler = case bowler when $2 then $3 else bowler end, wicket_player = case wicket_player when $2 then $3 else wicket_player end,
		  wicket_fielder = case wicket_fielder when $2 then $3 else wicket_fielder end
		where match_id = $1 and loop > (select max(loop) from balls where match_id = $1) - $4
		  and $2 in (batter, non_striker, bowler, wicket_player, wicket_fielder)`, matchID, old, name, ReplayLoops+1)
	return err
}

// SetPhoto gives a player or a team another picture, or none without a jpeg.
func (s *Store) SetPhoto(ctx context.Context, ofTeam bool, id, photo string, jpeg []byte) error {
	table, missing := "players", ErrNoPlayer
	if ofTeam {
		table, missing = "teams", ErrNoTeam
	}
	return s.changeRoster(ctx, func(ctx context.Context, tx pgx.Tx) error {
		if len(jpeg) > 0 {
			if _, err := tx.Exec(ctx, `insert into photos (id, jpeg) values ($1, $2) on conflict do nothing`, photo, jpeg); err != nil {
				return err
			}
		}
		tag, err := tx.Exec(ctx, `update `+table+` set photo = nullif($2, '') where id = $1`, id, photo)
		if err == nil && tag.RowsAffected() == 0 {
			err = missing
		}
		return cmp.Or(err, sweepPhotos(ctx, tx))
	})
}

// sweepPhotos forgets the pictures that nobody has any more.
func sweepPhotos(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
		delete from photos f where not exists (select 1 from players where photo = f.id) and not exists (select 1 from teams where photo = f.id)`)
	return err
}

// Photo returns a picture, or nil if there is none with that id.
func (s *Store) Photo(ctx context.Context, id string) (jpeg []byte, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err = s.pool.QueryRow(ctx, `select jpeg from photos where id = $1`, id).Scan(&jpeg)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return jpeg, err
}

// linkPlayers finds the page of everybody in a match, and makes one for whoever is new. was is
// the match before a change, or nil. The ids that came with now are only suggestions. It needs
// lockRoster.
func linkPlayers(ctx context.Context, tx pgx.Tx, was, now *cricket.Match) error {
	if was != nil && linked(now) && now.SameScoreboard(was) {
		return nil
	}
	before := map[string]string{} // by name
	if was != nil {
		for _, t := range was.Teams {
			for _, p := range t.Players {
				before[strings.ToLower(p.Name)] = p.ID
			}
		}
	}
	var ids []string
	for i := range now.Teams {
		for j := range now.Teams[i].Players {
			p := &now.Teams[i].Players[j]
			p.ID = cmp.Or(before[strings.ToLower(p.Name)], p.ID)
			ids = append(ids, p.ID)
		}
	}
	type page struct{ ID, TeamID, Name string }
	rows, err := tx.Query(ctx, `select id, team_id, lower(name) from players where id = any($1)`, ids)
	if err != nil {
		return err
	}
	pages, err := pgx.CollectRows(rows, pgx.RowToStructByPos[page])
	if err != nil {
		return err
	}
	for i := range now.Teams {
		side, teamID, unknown := &now.Teams[i], "", false
		for j := range side.Players {
			p := &side.Players[j]
			at := slices.IndexFunc(pages, func(known page) bool { return known.ID == p.ID && known.Name == strings.ToLower(p.Name) })
			if at < 0 { // another name is another player
				p.ID, unknown = "", true
			} else {
				teamID = cmp.Or(teamID, pages[at].TeamID)
			}
		}
		if !unknown {
			continue
		}
		if teamID == "" {
			err := tx.QueryRow(ctx, `select id from teams where lower(name) = lower($1)`, side.Name).Scan(&teamID)
			if errors.Is(err, pgx.ErrNoRows) {
				teamID, err = addTeam(ctx, tx, side.Name, side.Short)
			}
			if err != nil {
				return err
			}
		}
		for j := range side.Players {
			p := &side.Players[j]
			if p.ID != "" {
				continue
			}
			err := tx.QueryRow(ctx, `select id from players where team_id = $1 and lower(name) = lower($2)`, teamID, p.Name).Scan(&p.ID)
			if errors.Is(err, pgx.ErrNoRows) {
				if p.ID, err = freeID(ctx, tx, "players", p.Name); err == nil {
					_, err = tx.Exec(ctx, insertPlayer, values(&roster.Player{ID: p.ID, TeamID: teamID, Name: p.Name, Role: p.Role, Bowls: p.Bowls, Facts: []roster.Fact{}})...)
				}
			}
			if err != nil {
				return err
			}
		}
	}
	return nil
}

func linked(m *cricket.Match) bool {
	for _, t := range m.Teams {
		if slices.ContainsFunc(t.Players, func(p cricket.Player) bool { return p.ID == "" }) {
			return false
		}
	}
	return true
}

// LinkMatches gives a page to the players of matches from before there were any.
func (s *Store) LinkMatches(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `select id from matches where jsonb_path_exists(teams, '$[*].players[*] ? (!exists(@.id))')`)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	for _, id := range ids {
		err = cmp.Or(err, s.EditMatch(ctx, id, func(*Fixture, []cricket.Ball) error { return nil }))
	}
	return err
}

// recordScores writes down what everybody did in a repeat of a match that is over.
func recordScores(ctx context.Context, tx pgx.Tx, f *Fixture, after *cricket.State, ts string) error {
	type line struct {
		PlayerID string `json:"player_id"`
		roster.Score
	}
	list := []line{}
	for id, score := range roster.ScoresOf(&f.Match, after) {
		list = append(list, line{id, *score})
	}
	_, err := tx.Exec(ctx, `
		insert into scores (player_id, match_id, loop, played_at, title, against, result, runs, balls, fours, sixes, how_out,
		  bowled, maidens, conceded, wickets, catches, stumpings, run_outs)
		select p.id, $1, $2, $3::text::timestamptz, $4, s.against, $5, s.runs, s.balls, s.fours, s.sixes, s."out",
		  s.bowled, s.maidens, s.conceded, s.wickets, s.catches, s.stumpings, s."runOuts"
		from jsonb_to_recordset($6) as s(player_id text, against text, runs int, balls int, fours int, sixes int, "out" text,
		  bowled int, maidens int, conceded int, wickets int, catches int, stumpings int, "runOuts" int)
		join players p on p.id = s.player_id
		on conflict (match_id, loop, player_id) do nothing`,
		f.ID, after.Loop, ts, f.Title, string(after.Result), list)
	return err
}

const forgetScores = `delete from scores where match_id = $1 and loop = $2`

// renewScores writes the scores of the current repeat again, after staff have changed the match.
func renewScores(ctx context.Context, tx pgx.Tx, f *Fixture, balls []cricket.Ball) error {
	if len(balls) == 0 {
		return nil
	}
	if _, err := tx.Exec(ctx, forgetScores, f.ID, balls[0].Loop); err != nil {
		return err
	}
	state, err := cricket.Replay(&f.Match, balls)
	if err != nil || state.Result == "" && f.Phase != Finished {
		return err
	}
	return recordScores(ctx, tx, f, state, balls[len(balls)-1].TS)
}

const catchUpLoops = 60

// CatchUpScores writes down the scores of matches that ended before we did that, or while an
// older version of the server was bowling.
func (s *Store) CatchUpScores(ctx context.Context) error {
	rows, err := s.pool.Query(ctx, `
		select b.match_id, b.loop from matches m cross join lateral (select max(loop) as last from balls where match_id = m.id) l
		join balls b on b.match_id = m.id and b.loop > l.last - $1
		group by b.match_id, b.loop, l.last, m.phase
		having (bool_or(b.innings = 2 and b.ends_innings) or m.phase = 'finished' and b.loop = l.last)
		  and not exists (select 1 from scores s where s.match_id = b.match_id and s.loop = b.loop)
		order by 1, 2`, catchUpLoops)
	if err != nil {
		return err
	}
	type repeat struct {
		MatchID string
		Loop    int
	}
	missing, err := pgx.CollectRows(rows, pgx.RowToStructByPos[repeat])
	if err != nil {
		return err
	}
	for _, r := range missing {
		if err := s.catchUp(ctx, r.MatchID, r.Loop); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) catchUp(ctx context.Context, matchID string, loop int) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		f, _, err := fixture(ctx, tx, matchID, "for share")
		if errors.Is(err, ErrNoMatch) {
			return nil
		}
		if err != nil {
			return err
		}
		balls, err := readBalls(ctx, tx, `where match_id = $1 and loop = $2 order by seq`, matchID, loop)
		if err != nil || len(balls) == 0 {
			return err
		}
		state, err := cricket.Replay(&f.Match, balls)
		if err != nil || state.Result == "" && f.Phase != Finished {
			return nil // other people played in it, or it is not over after all
		}
		return recordScores(ctx, tx, f, state, balls[len(balls)-1].TS)
	})
}
