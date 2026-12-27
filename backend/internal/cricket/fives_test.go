package cricket

import (
	"maps"
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

// pointsFromCards adds the points up in another way than Apply does: from the finished
// scorecards. Only dot balls need the balls themselves.
func pointsFromCards(s *State, balls []Ball) map[string]int {
	points := map[string]int{}
	for _, inn := range s.Innings {
		direct := map[string]int{}
		for _, b := range inn.Batters {
			points[b.Name] += b.Runs + b.Fours + 2*b.Sixes
			if b.Runs >= 50 {
				points[b.Name] += 8
			}
			if b.Runs >= 100 {
				points[b.Name] += 16
			}
			if b.Out == nil {
				continue
			}
			if b.Runs == 0 {
				points[b.Name] -= 2
			}
			switch b.Out.Kind {
			case Bowled, LBW:
				direct[b.Out.Bowler]++
			case Caught:
				points[string(b.Out.Fielder)] += 8
			default:
				points[string(b.Out.Fielder)] += 12
			}
		}
		for _, b := range inn.Bowlers {
			points[b.Name] += 20*b.Wickets + 12*b.Maidens + 8*direct[b.Name]
			if b.Wickets >= 3 {
				points[b.Name] += 8
			}
		}
	}
	for _, b := range balls {
		if b.Legal && b.Runs == 0 {
			points[b.Bowler]++
		}
	}
	maps.DeleteFunc(points, func(_ string, n int) bool { return n == 0 })
	return points
}

func TestPointsAgreeWithTheScorecards(t *testing.T) {
	m, rng := DemoMatch(), rand.New(rand.NewPCG(11, 0))
	state := NewLoop(m, 1, 0)
	seen := map[string]bool{}
	for state.Loop <= 200 {
		var balls []Ball
		for state = NewLoop(m, state.Loop, state.Seq); state.Result == ""; {
			b, after, err := Simulate(m, state, rng.Float64, time.Unix(0, 0))
			if err != nil {
				t.Fatal(err)
			}
			balls, state = append(balls, b), after
		}
		got := maps.Clone(state.Points)
		maps.DeleteFunc(got, func(_ string, n int) bool { return n == 0 })
		if want := pointsFromCards(state, balls); !maps.Equal(got, want) {
			t.Fatalf("match %d: %v, but the scorecards say %v", state.Loop, got, want)
		}
		for _, inn := range state.Innings {
			for _, b := range inn.Batters {
				seen["hundred"] = seen["hundred"] || b.Runs >= 100
				seen["duck"] = seen["duck"] || b.Out != nil && b.Runs == 0
			}
			for _, b := range inn.Bowlers {
				seen["maiden"] = seen["maiden"] || b.Maidens > 0
				seen["three wickets"] = seen["three wickets"] || b.Wickets >= 3
			}
		}
		state.Loop++
	}
	for _, what := range []string{"hundred", "duck", "maiden", "three wickets"} {
		if !seen[what] {
			t.Errorf("200 matches without a %s, so that was not tested", what)
		}
	}
}

// A five that joins in the middle earns exactly what its players do from that over on, whenever
// that is, and the table for the database says the same.
func TestAFiveCountsFromItsOver(t *testing.T) {
	m, rng := DemoMatch(), rand.New(rand.NewPCG(5, 0))
	early := 0
	for loop := 1; loop <= 20; loop++ {
		type entry struct {
			five Five
			from OverID
			sum  map[string]int
		}
		var entries []*entry
		state := NewLoop(m, loop, 0)
		for state.Result == "" {
			if from := state.NextOver(m); from.Loop == loop && !slices.ContainsFunc(entries, func(e *entry) bool { return e.from == from }) {
				entries = append(entries, &entry{Rival(m, state, from, rng.Float64), from, map[string]int{}})
			}
			b, after, err := Simulate(m, state, rng.Float64, time.Unix(0, 0))
			if err != nil {
				t.Fatal(err)
			}
			for _, e := range entries {
				begun := OverID{loop, b.Innings, b.Over}.Compare(e.from) >= 0
				if base := after.Base(e.from); (base != nil) != begun {
					t.Fatalf("%+v in %+v: begun is %v", e.from, b, base != nil)
				}
				if begun {
					for name, n := range after.Points {
						e.sum[name] += n - state.Points[name]
					}
				}
			}
			state = after
		}
		w := state.Worth(m)
		for _, e := range entries {
			if state.Base(e.from) == nil {
				if e.from.Innings != 2 || e.from.Over <= state.Current().Over.Number {
					t.Fatalf("%+v never began", e.from)
				}
				continue // the match was won before that
			}
			if first := state.starts[slices.IndexFunc(state.starts, func(s start) bool { return s.over.Compare(e.from) >= 0 })]; first.over != e.from {
				early++ // the innings ended before that over
			}
			want := e.five.Earned(e.sum, nil)
			if got := e.five.Earned(state.Points, state.Base(e.from)); got != want {
				t.Errorf("from %+v: %v points, want %v", e.from, got, want)
			}
			table := map[string]int{}
			for i := range w.Points {
				if w.Innings[i] == e.from.Innings && w.Over[i] == e.from.Over {
					table[w.Player[i]] += w.Points[i]
				}
			}
			if got := e.five.Earned(table, nil); got != want {
				t.Errorf("from %+v: %v points in the table, want %v", e.from, got, want)
			}
		}
	}
	if early == 0 {
		t.Error("no innings ended early, so that was not tested")
	}
}

func TestCheckingAFive(t *testing.T) {
	m := DemoMatch()
	a, b := m.Teams[0].Players, m.Teams[1].Players
	names := func(players ...Player) (list []string) {
		for _, p := range players {
			list = append(list, p.Name)
		}
		return list
	}
	good := names(a[0], a[1], a[2], b[0], b[1])
	for _, c := range []struct {
		what string
		five Five
		ok   bool
	}{
		{"three and two", Five{good, good[0], good[4]}, true},
		{"nobody", Five{}, false},
		{"four", Five{good[:4], good[0], good[1]}, false},
		{"six", Five{append(slices.Clone(good), b[2].Name), good[0], good[1]}, false},
		{"four from one team", Five{names(a[0], a[1], a[2], a[3], b[1]), good[0], good[1]}, false},
		{"the same one twice", Five{names(a[0], a[0], a[2], b[0], b[1]), good[0], good[2]}, false},
		{"a stranger", Five{append(slices.Clone(good[:4]), "Virat"), good[0], good[1]}, false},
		{"no captain", Five{good, "", good[1]}, false},
		{"a captain from outside", Five{good, a[7].Name, good[1]}, false},
		{"captain and vice-captain in one", Five{good, good[1], good[1]}, false},
	} {
		if err := c.five.Check(m); (err == nil) != c.ok {
			t.Errorf("%s: %v", c.what, err)
		}
	}
}

// The computer always comes up with a five that the rules allow, also between the smallest teams
// and right before the end.
func TestTheRivalPlaysByTheRules(t *testing.T) {
	small := DemoMatch()
	small.Overs = 1
	for i := range small.Teams {
		p := small.Teams[i].Players
		small.Teams[i].Players = append(slices.Clone(p[:0:0]), p[2], p[3], p[5], p[7], p[8])
	}
	small.Teams[1].Players[0], small.Teams[1].Players[1] = DemoMatch().Teams[1].Players[2], DemoMatch().Teams[1].Players[3]
	if err := small.Check(); err != nil {
		t.Fatal(err)
	}
	rng := rand.New(rand.NewPCG(9, 0))
	for _, m := range []*Match{DemoMatch(), small} {
		for state := NewLoop(m, 1, 0); state.Loop < 6; {
			for _, repeats := range []bool{true, false} {
				from := state.FiveStart(m, repeats)
				five := Rival(m, state, from, rng.Float64)
				if err := five.Check(m); err != nil {
					t.Fatalf("after ball %d: %v %+v", state.Seq, err, five)
				}
				if late := from.Loop == state.Loop && from.Innings == 2 && from.Over > m.Overs-m.Overs/4; late && repeats {
					t.Errorf("a five may start in %+v, with next to nothing left to play", from)
				}
			}
			_, after, err := Simulate(m, state, rng.Float64, time.Unix(0, 0))
			if err != nil {
				t.Fatal(err)
			}
			state = after
		}
	}
}
