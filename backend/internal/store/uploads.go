package store

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/roster"
)

// Report is what a file does, or would do.
type Report struct {
	Kind     string           `json:"kind"` // players or scores
	Lines    int              `json:"lines"`
	Added    int              `json:"added"`
	Changed  int              `json:"changed"`
	Same     int              `json:"same"`
	NewTeams []string         `json:"newTeams"`
	Extra    []string         `json:"extra"`   // columns that became details of their own
	Ignored  []string         `json:"ignored"` // columns that we do nothing with
	Problems []roster.Problem `json:"problems"`
	Saved    bool             `json:"saved"`
}

var errOnlyLooking = errors.New("nothing is to be saved")

// Upload does what a file says: all of it or, if there is a problem in any line, nothing.
// Without save it only finds out what would happen, by doing it and taking it back.
func (s *Store) Upload(ctx context.Context, file *roster.File, save bool) (*Report, error) {
	r := &Report{Kind: file.Kind, NewTeams: []string{}, Extra: file.Extra, Ignored: file.Ignored, Problems: file.Problems}
	err := s.changeRoster(ctx, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		if file.Kind == roster.Scores {
			err = uploadScores(ctx, tx, file, r)
		} else {
			err = uploadPlayers(ctx, tx, file, r)
		}
		if err == nil && (!save || len(r.Problems) > 0) {
			err = errOnlyLooking
		}
		return err
	})
	slices.SortStableFunc(r.Problems, func(a, b roster.Problem) int { return cmp.Compare(a.Line, b.Line) })
	if errors.Is(err, errOnlyLooking) {
		return r, nil
	}
	r.Saved = err == nil
	return r, err
}

func (r *Report) problem(line int, text string) {
	r.Problems = append(r.Problems, roster.Problem{Line: line, Text: text})
}

func set[T any](into *T, from *T) {
	if from != nil {
		*into = *from
	}
}

func uploadPlayers(ctx context.Context, tx pgx.Tx, file *roster.File, r *Report) error {
	r.Lines = len(file.Players)
	list, err := teams(ctx, tx)
	if err != nil {
		return err
	}
	seen, batch := map[string]int{}, &pgx.Batch{}
	for _, line := range file.Players {
		if slices.ContainsFunc(file.Problems, func(p roster.Problem) bool { return p.Line == line.Line }) {
			continue // one is enough
		}
		key := strings.ToLower(line.Team + "\n" + line.Name)
		if before, twice := seen[key]; twice {
			r.problem(line.Line, fmt.Sprintf("%s is already in line %d.", line.Name, before))
			continue
		}
		seen[key] = line.Line

		at := slices.IndexFunc(list, func(t roster.Team) bool { return strings.EqualFold(t.Name, line.Team) })
		if at < 0 {
			t := roster.Team{Name: line.Team, Short: cmp.Or(line.Short, shortOf(line.Team))}
			if err := t.Clean(); err != nil {
				r.problem(line.Line, err.Error())
				continue
			}
			if len(list) >= roster.MaxTeams {
				r.problem(line.Line, tooManyTeams.Error())
				break
			}
			if t.ID, err = addTeam(ctx, tx, t.Name, t.Short); err != nil {
				return err
			}
			list, at = append(list, t), len(list)
			r.NewTeams = append(r.NewTeams, t.Name)
		}
		team := &list[at]

		is := slices.IndexFunc(team.Players, func(p roster.Player) bool { return strings.EqualFold(p.Name, line.Name) })
		p := roster.Player{TeamID: team.ID, Name: line.Name}
		if is >= 0 {
			p = team.Players[is]
			p.Facts = slices.Clone(p.Facts)
		} else if line.Role == nil || *line.Role == "" {
			r.problem(line.Line, line.Name+" is new, so the role is needed: batter, wicket-keeper, all-rounder or bowler.")
			continue
		}
		was := p
		set(&p.Role, line.Role)
		if p.Role == "wk" || p.Role == "bat" && line.Role != nil && line.Bowls == nil && was.Role != "bat" {
			p.Bowls = "" // they do not any more
		}
		set(&p.Bowls, line.Bowls)
		set(&p.Shirt, line.Shirt)
		set(&p.Born, line.Born)
		set(&p.Home, line.Home)
		set(&p.Bats, line.Bats)
		set(&p.Style, line.Style)
		set(&p.About, line.About)
		for _, fact := range line.Facts {
			i := slices.IndexFunc(p.Facts, func(f roster.Fact) bool { return strings.EqualFold(f.Label, fact.Label) })
			switch {
			case i >= 0 && fact.Value == "":
				p.Facts = slices.Delete(p.Facts, i, i+1)
			case i >= 0:
				p.Facts[i].Value = fact.Value
			case fact.Value != "":
				p.Facts = append(p.Facts, fact)
			}
		}
		if err := p.Clean(); err != nil {
			r.problem(line.Line, err.Error())
			continue
		}
		if is >= 0 {
			if reflect.DeepEqual(p, was) {
				r.Same++
				continue
			}
			r.Changed++
			batch.Queue(updatePlayer, values(&p)...)
			continue
		}
		if len(team.Players) >= roster.MaxSquad {
			r.problem(line.Line, fmt.Sprintf("%s would have more than %d players.", team.Name, roster.MaxSquad))
			continue
		}
		if p.ID, err = freeID(ctx, tx, "players", p.Name); err != nil {
			return err
		}
		// At once, so that the next one with this name gets another id.
		if _, err := tx.Exec(ctx, insertPlayer, values(&p)...); err != nil {
			return err
		}
		team.Players = append(team.Players, p)
		r.Added++
	}
	if batch.Len() == 0 {
		return nil
	}
	return tx.SendBatch(ctx, batch).Close()
}

// shortOf makes a short name for a team: the first letters of its words or of its only word.
func shortOf(team string) string {
	words := strings.FieldsFunc(roster.Slug(team), func(r rune) bool { return r == '-' })
	short := ""
	for _, word := range words {
		short += word[:1]
	}
	if len(words) < 2 {
		short = words[0][:min(3, len(words[0]))]
	}
	if len(short) < 2 {
		short += "XI"
	}
	return strings.ToUpper(short[:min(4, len(short))])
}

func uploadScores(ctx context.Context, tx pgx.Tx, file *roster.File, r *Report) error {
	r.Lines = len(file.Scores)
	list, err := teams(ctx, tx)
	if err != nil {
		return err
	}
	type known struct{ id, team string }
	byName := map[string][]known{}
	for _, t := range list {
		for _, p := range t.Players {
			name := strings.ToLower(p.Name)
			byName[name] = append(byName[name], known{p.ID, t.Name})
		}
	}
	rows, err := tx.Query(ctx, `
		select player_id || to_char(played_at at time zone 'utc', 'YYYY-MM-DD') || lower(title),
		  row(against, result, runs, balls, fours, sixes, how_out, bowled, maidens, conceded, wickets, catches, stumpings, run_outs)::text
		from scores where match_id is null`)
	if err != nil {
		return err
	}
	before := map[string]string{}
	var key, row string
	if _, err := pgx.ForEachRow(rows, []any{&key, &row}, func() error { before[key] = row; return nil }); err != nil {
		return err
	}
	seen, batch := map[string]int{}, &pgx.Batch{}
	for _, line := range file.Scores {
		people := byName[strings.ToLower(line.Player)]
		if line.Team != "" {
			people = slices.DeleteFunc(slices.Clone(people), func(k known) bool { return !strings.EqualFold(k.team, line.Team) })
		}
		switch {
		case len(people) == 0 && line.Team != "":
			r.problem(line.Line, fmt.Sprintf("There is no %s in %s. Add the player first.", line.Player, line.Team))
			continue
		case len(people) == 0:
			r.problem(line.Line, fmt.Sprintf("There is no player called %s. Add the player first.", line.Player))
			continue
		case len(people) > 1:
			r.problem(line.Line, fmt.Sprintf("There is more than one %s. Say which team in a column “team”.", line.Player))
			continue
		}
		s := &line.Score
		key := people[0].id + s.At + strings.ToLower(s.Title)
		if twin, twice := seen[key]; twice {
			r.problem(line.Line, fmt.Sprintf("This is the same match of %s as in line %d.", line.Player, twin))
			continue
		}
		seen[key] = line.Line
		// Noon, so that it is the same day nearly everywhere.
		batch.Queue(`
			insert into scores as s (player_id, played_at, title, against, result, runs, balls, fours, sixes, how_out,
			  bowled, maidens, conceded, wickets, catches, stumpings, run_outs)
			values ($1, $2::text::timestamptz, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
			on conflict (player_id, played_at, lower(title)) where match_id is null do update set
			  title = excluded.title, against = excluded.against, result = excluded.result, runs = excluded.runs, balls = excluded.balls,
			  fours = excluded.fours, sixes = excluded.sixes, how_out = excluded.how_out, bowled = excluded.bowled, maidens = excluded.maidens,
			  conceded = excluded.conceded, wickets = excluded.wickets, catches = excluded.catches, stumpings = excluded.stumpings, run_outs = excluded.run_outs
			returning row(against, result, runs, balls, fours, sixes, how_out, bowled, maidens, conceded, wickets, catches, stumpings, run_outs)::text`,
			people[0].id, s.At+"T12:00:00Z", s.Title, s.Against, s.Result, s.Runs, s.Balls, s.Fours, s.Sixes, s.Out,
			s.Bowled, s.Maidens, s.Conceded, s.Wickets, s.Catches, s.Stumpings, s.RunOuts,
		).QueryRow(func(row pgx.Row) error {
			var now string
			if err := row.Scan(&now); err != nil {
				return err
			}
			switch was, there := before[key]; {
			case !there:
				r.Added++
			case was == now:
				r.Same++
			default:
				r.Changed++
			}
			return nil
		})
	}
	if batch.Len() == 0 {
		return nil
	}
	return tx.SendBatch(ctx, batch).Close()
}
