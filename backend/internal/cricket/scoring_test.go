package cricket

import (
	"reflect"
	"slices"
	"testing"
)

const (
	opener  = "Ishaan Velkar"
	partner = "Rohan Naik"
	third   = "Advait Sawant"
)

// play bowls the given balls to the opening pair and returns the innings.
func play(t *testing.T, balls ...Ball) *Innings {
	t.Helper()
	m := DemoMatch()
	s := NewLoop(m, 1, 0)
	for i, b := range balls {
		b.Seq, b.Loop, b.Innings, b.Over = i+1, 1, 1, 1
		b.Batter, b.NonStriker, b.Bowler = opener, partner, "Harsha Mudigonda"
		b.Runs = b.RunsBat + b.Extras
		b.Legal = b.Extra != Wide && b.Extra != NoBall
		next, err := Apply(m, s, b)
		if err != nil {
			t.Fatal(err)
		}
		s = next
	}
	return s.Current()
}

func same(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s: got %+v, want %+v", what, got, want)
	}
}

func dotBalls(n int) []Ball { return make([]Ball, n) }

func TestOversAndRunRate(t *testing.T) {
	for balls, want := range map[int]string{0: "0.0", 5: "0.5", 6: "1.0", 7: "1.1", 119: "19.5", 120: "20.0"} {
		same(t, "overs", OversText(balls), want)
	}
	same(t, "10 runs from 1.3 overs", RunRate(10, 9), 6.67) // 1.3 overs is one and a half overs
	same(t, "no balls yet", RunRate(0, 0), 0.0)
}

func TestExtras(t *testing.T) {
	t.Run("a wide adds a run but no ball to anyone", func(t *testing.T) {
		inn := play(t, Ball{Extra: Wide, Extras: 1})
		same(t, "score", []int{inn.Runs, inn.Balls, inn.Extras.Wide}, []int{1, 0, 1})
		same(t, "striker", inn.Striker, Maybe(opener))
		same(t, "batter", inn.Batters[0], BatterLine{Name: opener})
		same(t, "bowler", inn.Bowlers[0], BowlerLine{Name: "Harsha Mudigonda", Runs: 1})
	})
	t.Run("a wide with a run taken swaps the batters", func(t *testing.T) {
		inn := play(t, Ball{Extra: Wide, Extras: 2})
		same(t, "score", []int{inn.Runs, inn.Balls}, []int{2, 0})
		same(t, "striker", inn.Striker, Maybe(partner))
	})
	t.Run("a no-ball hit for four is 5 runs, 4 to the batter, and a free hit", func(t *testing.T) {
		inn := play(t, Ball{Extra: NoBall, Extras: 1, RunsBat: 4})
		same(t, "score", []int{inn.Runs, inn.Balls}, []int{5, 0})
		same(t, "free hit", inn.FreeHit, true)
		same(t, "batter", inn.Batters[0], BatterLine{Name: opener, Runs: 4, Balls: 1, Fours: 1})
		same(t, "bowler", inn.Bowlers[0], BowlerLine{Name: "Harsha Mudigonda", Runs: 5})
	})
	t.Run("a free hit survives a wide and ends on a legal ball", func(t *testing.T) {
		noBall, wide := Ball{Extra: NoBall, Extras: 1}, Ball{Extra: Wide, Extras: 1}
		same(t, "after a wide", play(t, noBall, wide).FreeHit, true)
		same(t, "after a legal ball", play(t, noBall, wide, Ball{}).FreeHit, false)
	})
	t.Run("byes and leg-byes count as balls but not against the bowler", func(t *testing.T) {
		inn := play(t, Ball{Extra: Bye, Extras: 4}, Ball{Extra: LegBye, Extras: 1})
		same(t, "score", []int{inn.Runs, inn.Balls, inn.Extras.Bye, inn.Extras.LegBye}, []int{5, 2, 4, 1})
		same(t, "striker", inn.Striker, Maybe(partner))
		same(t, "batter", inn.Batters[0], BatterLine{Name: opener, Balls: 2})
		same(t, "bowler", inn.Bowlers[0], BowlerLine{Name: "Harsha Mudigonda", Balls: 2})
	})
}

func TestStrikeAndOvers(t *testing.T) {
	for runs, want := range map[int]Maybe{1: partner, 2: opener, 3: partner} {
		same(t, "striker after running", play(t, Ball{RunsBat: runs}).Striker, want)
	}
	wide := Ball{Extra: Wide, Extras: 1}
	same(t, "five balls and a wide is not an over", play(t, append(dotBalls(5), wide)...).OverRuns, []int{})
	over := play(t, append(dotBalls(5), wide, Ball{})...)
	same(t, "the sixth legal ball ends it", over.OverRuns, []int{1})
	same(t, "and the batters change ends", over.Striker, Maybe(partner))
	same(t, "a single off the last ball keeps the strike", play(t, append(dotBalls(5), Ball{RunsBat: 1})...).Striker, Maybe(opener))
	same(t, "byes do not spoil a maiden", play(t, append(dotBalls(5), Ball{Extra: Bye, Extras: 4})...).Bowlers[0].Maidens, 1)
	same(t, "a wide does", over.Bowlers[0].Maidens, 0)
}

func TestWickets(t *testing.T) {
	t.Run("the next batter comes in and the bowler gets the credit", func(t *testing.T) {
		inn := play(t, Ball{RunsBat: 2}, Ball{Wicket: &Wicket{Kind: Bowled, Player: opener}})
		same(t, "batters", []Maybe{inn.Striker, inn.NonStriker}, []Maybe{third, partner})
		same(t, "dismissal", inn.Batters[0].Out, &Dismissal{Kind: Bowled, Bowler: "Harsha Mudigonda"})
		same(t, "bowler", inn.Bowlers[0].Wickets, 1)
		same(t, "fall of wickets", inn.FallOf, []WicketFall{{1, 2, "0.2", opener}})
		same(t, "partnership", inn.Partnership, Partnership{})
	})
	t.Run("a run out counts the finished run and is not the bowler's wicket", func(t *testing.T) {
		inn := play(t, Ball{RunsBat: 1, Wicket: &Wicket{Kind: RunOut, Player: partner, Fielder: "Pranav Goud"}})
		same(t, "score", []int{inn.Runs, inn.Wickets, inn.Bowlers[0].Wickets}, []int{1, 1, 0})
		// They crossed, so the partner was on strike when run out.
		same(t, "batters", []Maybe{inn.Striker, inn.NonStriker}, []Maybe{third, opener})
	})
	t.Run("someone who is not batting cannot be out", func(t *testing.T) {
		m := DemoMatch()
		_, err := Apply(m, NewLoop(m, 1, 0), Ball{Seq: 1, Loop: 1, Innings: 1, Over: 1, Batter: opener, Wicket: &Wicket{Kind: RunOut, Player: third}})
		same(t, "error", err != nil, true)
	})
}

func TestApplyLeavesTheOldScoreboardAlone(t *testing.T) {
	m := DemoMatch()
	before := NewLoop(m, 1, 0)
	if _, err := Apply(m, before, Ball{Seq: 1, Loop: 1, Innings: 1, Over: 1, Ball: 1, Batter: opener, Bowler: "Harsha Mudigonda", RunsBat: 4, Runs: 4, Legal: true}); err != nil {
		t.Fatal(err)
	}
	same(t, "old scoreboard", before, NewLoop(m, 1, 0))
	same(t, "old over", slices.Equal(before.Current().Over.Balls, nil), true)
}
