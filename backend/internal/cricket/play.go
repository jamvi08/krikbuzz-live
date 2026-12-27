package cricket

import (
	"slices"
	"time"
)

// Refused is a rule of the game or of the match that somebody ran into, in words fit to
// show them.
type Refused string

func (r Refused) Error() string { return string(r) }

// Play is what a scorer says about a ball. The rest follows from the scoreboard.
type Play struct {
	// Bowler is needed for the first ball of an over, and ignored after that.
	Bowler string `json:"bowler"`
	Extra  string `json:"extra"`
	// Runs are those off the bat. For byes and leg-byes they are the ones that were run, and
	// for a wide those on top of the wide itself.
	Runs   int     `json:"runs"`
	Wicket *Wicket `json:"wicket"`
}

// delivery is the next ball as far as the scoreboard decides it, with the scoreboard it is
// bowled on.
func delivery(m *Match, current *State, now time.Time) (b Ball, before *State) {
	before = readyForNextBall(m, current)
	inn := before.Current()
	return Ball{
		Type: "ball", MatchID: m.ID, Seq: current.Seq + 1, Loop: before.Loop, Innings: inn.Number,
		Over: inn.Balls/6 + 1, Ball: inn.Balls%6 + 1,
		Batter: string(inn.Striker), NonStriker: string(inn.NonStriker), Bowler: string(inn.Over.Bowler),
		Legal: true,
		TS:    Timestamp(now),
	}, before
}

// finish works out the scoreboard after a ball and writes the score on it.
func finish(m *Match, before *State, b Ball) (Ball, *State, error) {
	b.Runs = b.RunsBat + b.Extras
	after, err := Apply(m, before, b)
	if err != nil {
		return Ball{}, nil, err
	}
	inn := after.Current()
	b.Score = Score{Runs: inn.Runs, Wickets: inn.Wickets, Overs: OversText(inn.Balls)}
	return b, after, nil
}

// Record turns what a scorer says into the next ball, with the scoreboard it leads to. What
// the scorer did not say, such as the shot, stays empty: nobody makes it up.
func Record(m *Match, current *State, p Play, now time.Time) (Ball, *State, error) {
	b, before := delivery(m, current, now)
	inn := before.Current()
	fielding := m.Team(inn.Bowling)
	refuse := func(why string) (Ball, *State, error) { return Ball{}, nil, Refused(why) }

	if inn.Over.Number != b.Over {
		switch {
		case p.Bowler == "":
			return refuse("Choose who bowls this over.")
		case !fielding.has(p.Bowler) || fielding.player(p.Bowler).Bowls == "":
			return refuse(p.Bowler + " does not bowl for " + fielding.Name + ".")
		case Maybe(p.Bowler) == inn.Over.Bowler:
			return refuse(p.Bowler + " bowled the last over. Choose somebody else.")
		}
		b.Bowler = p.Bowler
	}

	most := 6
	switch p.Extra {
	case "":
		b.RunsBat = p.Runs
	case Wide:
		b.Legal, b.Extras, most = false, 1+p.Runs, 4
	case NoBall:
		b.Legal, b.Extras, b.RunsBat = false, 1, p.Runs
	case Bye, LegBye:
		b.Extras = p.Runs
		if p.Runs < 1 {
			return refuse("Byes need at least one run.")
		}
	default:
		return refuse("An extra is a wide, no-ball, bye or leg-bye.")
	}
	b.Extra = Maybe(p.Extra)
	if p.Runs < 0 || p.Runs > most {
		return refuse("That is not a possible number of runs.")
	}

	if p.Wicket != nil {
		w := *p.Wicket
		switch {
		case !slices.Contains([]string{Bowled, Caught, LBW, RunOut, Stumped}, w.Kind):
			return refuse("Choose how the batter got out.")
		case w.Kind != RunOut && p.Extra != "":
			return refuse("On an extra, a batter can only be run out.")
		case w.Kind != RunOut && inn.FreeHit:
			return refuse("On a free hit, a batter can only be run out.")
		case w.Kind != RunOut && p.Runs > 0:
			return refuse("Runs only count with a run out.")
		case w.Kind == RunOut && w.Player != b.Batter && w.Player != b.NonStriker:
			return refuse("Choose which batter was run out.")
		}
		if w.Kind != RunOut {
			w.Player = b.Batter
		}
		if w.Kind == Bowled || w.Kind == LBW {
			w.Fielder = ""
		} else if !fielding.has(string(w.Fielder)) {
			return refuse("Choose the fielder.")
		}
		b.Wicket = &w
	}
	return finish(m, before, b)
}

func (t *Team) has(name string) bool {
	return slices.ContainsFunc(t.Players, func(p Player) bool { return p.Name == name })
}
