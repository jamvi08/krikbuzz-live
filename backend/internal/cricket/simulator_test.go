package cricket

import (
	"math/rand/v2"
	"reflect"
	"regexp"
	"slices"
	"testing"
	"time"
)

type game struct {
	balls []Ball
	state *State
}

func playGames(t *testing.T, count int) []game {
	t.Helper()
	rng := rand.New(rand.NewPCG(42, 0)).Float64
	m := DemoMatch()
	state := NewLoop(m, 1, 0)
	games := make([]game, 0, count)
	var balls []Ball
	for len(games) < count {
		b, next, err := Simulate(m, state, rng, time.Unix(0, 0))
		if err != nil {
			t.Fatal(err)
		}
		state = next
		balls = append(balls, b)
		if state.Result != "" {
			games = append(games, game{balls, state})
			balls = nil
		}
	}
	return games
}

func Test200Matches(t *testing.T) {
	games := playGames(t, 200)

	t.Run("balls are numbered without a gap, across matches", func(t *testing.T) {
		seq := 0
		for i, g := range games {
			if g.state.Loop != i+1 {
				t.Fatalf("match %d is numbered %d", i+1, g.state.Loop)
			}
			for _, b := range g.balls {
				if seq++; b.Seq != seq {
					t.Fatalf("got seq %d, want %d", b.Seq, seq)
				}
			}
		}
	})

	t.Run("every scorecard adds up", func(t *testing.T) {
		for _, g := range games {
			for _, inn := range g.state.Innings {
				var ballRuns, legal, bat, bowl, bowled, out, overs int
				for _, b := range g.balls {
					if b.Innings != inn.Number {
						continue
					}
					ballRuns += b.Runs
					if b.Legal {
						legal++
					}
				}
				for _, b := range inn.Batters {
					bat += b.Runs
					if b.Out != nil {
						out++
					}
				}
				for _, b := range inn.Bowlers {
					bowl += b.Runs
					bowled += b.Balls
					if b.Balls > 24 {
						t.Errorf("%s bowled %d balls", b.Name, b.Balls)
					}
				}
				for _, r := range inn.OverRuns {
					overs += r
				}
				x := inn.Extras
				for name, got := range map[string]int{
					"balls": ballRuns, "batters": bat + x.Wide + x.NoBall + x.Bye + x.LegBye,
					"bowlers": bowl + x.Bye + x.LegBye, "overs": overs,
				} {
					if got != inn.Runs {
						t.Errorf("match %d innings %d: %s give %d runs, scoreboard says %d", g.state.Loop, inn.Number, name, got, inn.Runs)
					}
				}
				if legal != inn.Balls || bowled != inn.Balls || out != inn.Wickets {
					t.Errorf("match %d innings %d: legal %d, bowled %d, balls %d; out %d, wickets %d",
						g.state.Loop, inn.Number, legal, bowled, inn.Balls, out, inn.Wickets)
				}
			}
		}
	})

	t.Run("overs have six legal balls and one bowler, who never bowls two in a row", func(t *testing.T) {
		for _, g := range games {
			for _, inn := range g.state.Innings {
				bowlers := map[int]string{}
				legal := map[int]int{}
				for _, b := range g.balls {
					if b.Innings != inn.Number {
						continue
					}
					if known, ok := bowlers[b.Over]; ok && known != b.Bowler {
						t.Fatalf("over %d has two bowlers", b.Over)
					}
					bowlers[b.Over] = b.Bowler
					if b.Legal {
						legal[b.Over]++
					}
				}
				for over, bowler := range bowlers {
					if legal[over] != 6 && over != inn.Over.Number || legal[over] > 6 {
						t.Fatalf("over %d has %d legal balls", over, legal[over])
					}
					if bowlers[over-1] == bowler {
						t.Fatalf("%s bowled overs %d and %d", bowler, over-1, over)
					}
				}
			}
		}
	})

	t.Run("an innings ends for a real reason and the right side wins", func(t *testing.T) {
		wickets, runs := regexp.MustCompile(`won by \d+ wickets?$`), regexp.MustCompile(`won by \d+ runs?$`)
		for _, g := range games {
			first, second := g.state.Innings[0], g.state.Innings[1]
			complete := func(inn Innings) bool { return inn.Wickets == 10 || inn.Balls == 120 }
			result := string(g.state.Result)
			ok := complete(first) && *second.Target == first.Runs+1
			switch {
			case second.Runs > first.Runs:
				ok = ok && wickets.MatchString(result)
			case second.Runs == first.Runs:
				ok = ok && complete(second) && result == "Match tied"
			default:
				ok = ok && complete(second) && runs.MatchString(result)
			}
			if !ok {
				t.Errorf("match %d: %d/%d then %d/%d gave %q", g.state.Loop, first.Runs, first.Wickets, second.Runs, second.Wickets, result)
			}
		}
	})

	t.Run("a free hit can only be a run out", func(t *testing.T) {
		seen := 0
		for _, g := range games {
			free, innings := false, 0
			for _, b := range g.balls {
				if b.Innings != innings {
					free, innings = false, b.Innings
				}
				if free && b.Wicket != nil {
					if seen++; b.Wicket.Kind != RunOut {
						t.Errorf("seq %d: out %s off a free hit", b.Seq, b.Wicket.Kind)
					}
				}
				if b.Extra == NoBall {
					free = true
				} else if b.Legal {
					free = false
				}
			}
		}
		if seen == 0 {
			t.Error("no wicket fell off a free hit in 200 matches, so this test proved nothing")
		}
	})

	t.Run("the scoreboard can be rebuilt from the balls alone", func(t *testing.T) {
		m := DemoMatch()
		state := NewLoop(m, 1, 0)
		for _, g := range games {
			for _, b := range g.balls {
				next, err := Apply(m, state, b)
				if err != nil {
					t.Fatal(err)
				}
				state = next
				if inn := state.Current(); b.Score != (Score{inn.Runs, inn.Wickets, OversText(inn.Balls)}) {
					t.Fatalf("seq %d says %+v", b.Seq, b.Score)
				}
			}
			if !reflect.DeepEqual(state, g.state) {
				t.Fatalf("match %d was rebuilt differently", g.state.Loop)
			}
		}
	})

	t.Run("totals look like T20", func(t *testing.T) {
		var firsts []int
		for _, g := range games {
			firsts = append(firsts, g.state.Innings[0].Runs)
		}
		slices.Sort(firsts)
		if median := firsts[100]; median < 130 || median > 200 {
			t.Errorf("the median first innings is %d", median)
		}
	})
}
