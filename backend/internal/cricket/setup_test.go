package cricket

import (
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"
)

// small is the shortest match with the smallest teams there can be.
func small() *Match {
	side := func(id, name string) Team {
		return Team{ID: id, Name: name, Short: strings.ToUpper(id), Players: []Player{
			bat(name + " One"), keeper(name + " Two"), bat(name + " Three"), bowl(name+" Four", "pace"), bowl(name+" Five", "spin"),
		}}
	}
	return &Match{ID: "small", Title: "Small", Venue: "Here", Overs: 2, Teams: [2]Team{side("aa", "Ants"), side("bb", "Bees")}}
}

func TestEveryMatchThatPassesTheCheckCanBePlayed(t *testing.T) {
	t.Parallel()
	long := small()
	long.Overs = MaxOvers // two bowlers cannot bowl 50 overs within the limit of ten each
	for _, m := range []*Match{small(), long, DemoMatch()} {
		if err := m.Check(); err != nil {
			t.Fatal(err)
		}
		rng := rand.New(rand.NewPCG(3, 3)).Float64
		state := NewLoop(m, 1, 0)
		var balls []Ball
		for state.Loop < 30 {
			ball, after, err := Simulate(m, state, rng, time.Unix(0, 0))
			if err != nil {
				t.Fatal(err)
			}
			if ball.Loop != state.Loop {
				if err := m.Allows(m, balls); err != nil {
					t.Fatalf("a match does not fit itself: %v", err)
				}
				balls = nil
			}
			balls, state = append(balls, ball), after
		}
	}
}

func TestCheckRefuses(t *testing.T) {
	t.Parallel()
	for what, spoil := range map[string]func(m *Match){
		"no name":                 func(m *Match) { m.Title = "" },
		"a blank":                 func(m *Match) { m.Venue = "{batter}" },
		"no overs":                func(m *Match) { m.Overs = 0 },
		"too many overs":          func(m *Match) { m.Overs = 51 },
		"the same team twice":     func(m *Match) { m.Teams[1].ID = "aa" },
		"the same short name":     func(m *Match) { m.Teams[1].Short = "AA" },
		"a long short name":       func(m *Match) { m.Teams[1].Short = "ABCDE" },
		"four players":            func(m *Match) { m.Teams[0].Players = m.Teams[0].Players[1:] },
		"a player in both teams":  func(m *Match) { m.Teams[1].Players[0].Name = "ants one" },
		"no wicket-keeper":        func(m *Match) { m.Teams[0].Players[1].Role = "bat" },
		"one bowler":              func(m *Match) { m.Teams[0].Players[4] = bat("Ants Five") },
		"a bowler without a kind": func(m *Match) { m.Teams[0].Players[4].Bowls = "" },
		"an unknown role":         func(m *Match) { m.Teams[0].Players[0].Role = "coach" },
	} {
		m := small()
		spoil(m)
		if _, refused := m.Check().(Refused); !refused {
			t.Errorf("%s was allowed", what)
		}
	}
}

func TestConditions(t *testing.T) {
	t.Parallel()
	// average returns the runs of a first innings, and how often the first team won.
	average := func(c Conditions) (runs, won float64) {
		m, rng := DemoMatch(), rand.New(rand.NewPCG(9, 9)).Float64
		state := NewLoop(m, 1, 0)
		const matches = 300
		for state.Loop < matches || state.Result == "" {
			_, after, err := c.Simulate(m, state, rng, time.Unix(0, 0))
			if err != nil {
				t.Fatal(err)
			}
			if after.Result != "" && state.Result == "" {
				runs += float64(after.Innings[0].Runs)
				if strings.HasPrefix(string(after.Result), m.Teams[0].Name) {
					won++
				}
			}
			state = after
		}
		return runs / matches, won / matches
	}
	fair, half := average(Conditions{})
	good, _ := average(Conditions{Pitch: "batting"})
	bad, _ := average(Conditions{Pitch: "bowling"})
	_, often := average(Conditions{Favourite: "kok"})
	_, seldom := average(Conditions{Favourite: "dec"})
	t.Logf("runs: %.0f fair, %.0f batting, %.0f bowling; first team wins %.2f fair, %.2f as favourite, %.2f against the favourite", fair, good, bad, half, often, seldom)
	if good < fair+10 || bad > fair-10 {
		t.Error("the pitch makes no difference")
	}
	if often < half+0.15 || seldom > half-0.15 || often > 0.97 || seldom < 0.03 {
		t.Error("being the favourite makes no difference, or all of it")
	}
}

func TestRecord(t *testing.T) {
	t.Parallel()
	m := small()
	state := NewLoop(m, 1, 0)
	seq := 0
	play := func(p Play) Ball {
		t.Helper()
		ball, after, err := Record(m, state, p, time.Unix(0, 0))
		if err != nil {
			t.Fatalf("%+v: %v", p, err)
		}
		if seq++; ball.Seq != seq || ball.Shot != "" || ball.Zone != "" || ball.Length != "" || ball.Speed != 0 {
			t.Errorf("%+v became %+v", p, ball)
		}
		state = after
		return ball
	}
	refused := func(p Play) {
		t.Helper()
		if _, _, err := Record(m, state, p, time.Unix(0, 0)); err == nil {
			t.Errorf("%+v was allowed", p)
		} else if _, ok := err.(Refused); !ok {
			t.Errorf("%+v: %v is not something to show a scorer", p, err)
		}
	}
	refused(Play{Runs: 1})                      // nobody bowls
	refused(Play{Bowler: "Ants Four"})          // the wrong team
	refused(Play{Bowler: "Bees One"})           // does not bowl
	refused(Play{Bowler: "Bees Four", Runs: 7}) // impossible
	refused(Play{Bowler: "Bees Four", Extra: Bye})
	refused(Play{Bowler: "Bees Four", Extra: "penalty"})

	play(Play{Bowler: "Bees Four", Runs: 1})
	if b := play(Play{Bowler: "Bees Five", Extra: Wide, Runs: 4}); b.Bowler != "Bees Four" || b.Extras != 5 || b.Legal {
		t.Errorf("a wide that ran to the rope: %+v", b)
	}
	play(Play{Extra: NoBall, Runs: 3})
	if !state.Current().FreeHit {
		t.Error("no free hit after a no-ball")
	}
	refused(Play{Wicket: &Wicket{Kind: Bowled}}) // on a free hit
	play(Play{Extra: LegBye, Runs: 2})
	refused(Play{Wicket: &Wicket{Kind: Caught}})                                           // by whom?
	refused(Play{Wicket: &Wicket{Kind: Caught, Fielder: "Ants One"}})                      // one of their own
	refused(Play{Wicket: &Wicket{Kind: RunOut, Fielder: "Bees One", Player: "Ants Five"}}) // is not in
	refused(Play{Runs: 1, Wicket: &Wicket{Kind: LBW}})                                     // no runs
	refused(Play{Extra: Wide, Wicket: &Wicket{Kind: Caught, Fielder: "Bees One"}})         // off a wide
	refused(Play{Wicket: &Wicket{Kind: "timed out"}})                                      // not here
	striker := state.Current().Striker
	if b := play(Play{Wicket: &Wicket{Kind: Caught, Fielder: "Bees One", Player: "Ants Five"}}); b.Wicket.Player != string(striker) {
		t.Errorf("%s is out, but %s was batting", b.Wicket.Player, striker)
	}
	out := string(state.Current().NonStriker)
	play(Play{Runs: 1, Wicket: &Wicket{Kind: RunOut, Fielder: "Bees Two", Player: out}})
	play(Play{Runs: 5})
	play(Play{Runs: 0})
	if state.Current().Balls != 6 {
		t.Fatalf("%d legal balls", state.Current().Balls)
	}
	refused(Play{Bowler: "Bees Four"}) // two overs in a row
	play(Play{Bowler: "Bees Five", Wicket: &Wicket{Kind: Stumped, Fielder: "Bees Two"}})
	play(Play{Wicket: &Wicket{Kind: LBW, Fielder: "Bees Two"}})
	inn := state.Current()
	if !inn.Done || inn.Wickets != 4 || inn.Runs != 1+5+4+2+1+5 {
		t.Errorf("the innings: %+v", inn)
	}
	play(Play{Bowler: "Ants Four", Runs: 6}) // the chase
	if state.Current().Batting != "bb" || state.Current().Runs != 6 {
		t.Errorf("the chase: %+v", state.Current())
	}
}

func TestAllows(t *testing.T) {
	t.Parallel()
	m := small()
	state := NewLoop(m, 1, 0)
	var balls []Ball
	for _, p := range []Play{
		{Bowler: "Bees Four", Runs: 2}, {Wicket: &Wicket{Kind: Caught, Fielder: "Bees One"}}, {Runs: 1}, {}, {}, {}, {Bowler: "Bees Five"},
	} {
		ball, after, err := Record(m, state, p, time.Unix(0, 0))
		if err != nil {
			t.Fatal(err)
		}
		balls, state = append(balls, ball), after
	}
	edit := func(change func(m *Match)) error {
		next := *m
		for i := range next.Teams {
			next.Teams[i].Players = slices.Clone(m.Teams[i].Players)
		}
		change(&next)
		return next.Allows(m, balls)
	}
	for what, change := range map[string]func(m *Match){
		"another name for the match": func(m *Match) { m.Title, m.Venue = "Final", "There" },
		"another name for a team":    func(m *Match) { m.Teams[0].Name = "Aces" },
		"other batters still to come": func(m *Match) {
			p := m.Teams[0].Players
			p[3], p[4] = p[4], p[3]
		},
		"a player who has done nothing": func(m *Match) { m.Teams[1].Players[2].Name = "Somebody Else" },
		"more overs":                    func(m *Match) { m.Overs = 5 },
	} {
		if err := edit(change); err != nil {
			t.Errorf("%s: %v", what, err)
		}
	}
	for what, change := range map[string]func(m *Match){
		"a batter who has batted":   func(m *Match) { m.Teams[0].Players[0].Name = "Somebody Else" },
		"a bowler who has bowled":   func(m *Match) { m.Teams[1].Players[3].Name = "Somebody Else" },
		"a fielder with a catch":    func(m *Match) { m.Teams[1].Players[0].Name = "Somebody Else" },
		"the order of who is out":   func(m *Match) { p := m.Teams[0].Players; p[0], p[2] = p[2], p[0] },
		"fewer overs than bowled":   func(m *Match) { m.Overs = 1 },
		"the teams the other way":   func(m *Match) { m.Teams[0], m.Teams[1] = m.Teams[1], m.Teams[0] },
		"a team that ends too soon": func(m *Match) { m.Teams[0].Players = m.Teams[0].Players[:2] },
	} {
		if err := edit(change); err == nil {
			t.Errorf("%s was allowed", what)
		}
	}
}
