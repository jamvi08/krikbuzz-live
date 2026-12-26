package cricket

import (
	"slices"
	"testing"
)

func TestBucketPoints(t *testing.T) {
	for runs, want := range map[int][]int{
		0: {10, 3, 0}, 5: {10, 3, 0},
		6: {3, 10, 3}, 10: {3, 10, 3},
		11: {0, 3, 10}, 36: {0, 3, 10},
	} {
		if got := BucketPoints(runs); !slices.Equal(got, want) {
			t.Errorf("%d runs: %v for %v, want %v", runs, got, Buckets, want)
		}
	}
}

// Plays 200 matches and checks, before every ball, which overs can be predicted.
func TestOpenOvers(t *testing.T) {
	m := DemoMatch()
	state := NewLoop(m, 1, 0)
	early := 0
	for _, g := range playGames(t, 200) {
		for _, b := range g.balls {
			over, next := OverID{b.Loop, b.Innings, b.Over}, state.NextOver(m)
			starts := b.Seq == 1 || state.OverEnded()
			if starts && next != over {
				t.Fatalf("seq %d starts %+v but the next over was said to be %+v", b.Seq, over, next)
			}
			if !starts && next.Compare(over) <= 0 {
				t.Fatalf("seq %d is in %+v, which was still open (next %+v)", b.Seq, over, next)
			}

			if id, open := state.OpenOver(m, next.Innings, next.Over); !open || id != next {
				t.Fatalf("before seq %d: the next over %+v is not open", b.Seq, next)
			}
			// Everything up to the over of the last ball is closed, unless it is over 1
			// of the next match. Everything later in this match is open.
			inn := state.Current()
			for innings := 1; innings <= 2; innings++ {
				for number := 1; number <= m.Overs; number++ {
					want := OverID{state.Loop, innings, number}.Compare(OverID{state.Loop, inn.Number, inn.Over.Number}) > 0
					if inn.Done && innings == inn.Number {
						want = false // this innings has no more overs
					}
					if next == (OverID{state.Loop + 1, innings, number}) {
						want = true
					}
					if _, open := state.OpenOver(m, innings, number); open != want {
						t.Fatalf("before seq %d: innings %d over %d open is %v (next %+v)", b.Seq, innings, number, open, next)
					}
				}
			}

			after, err := Apply(m, state, b)
			if err != nil {
				t.Fatal(err)
			}
			if after.OverEnded() && after.Current().Done && after.Current().Balls%6 != 0 {
				early++
			}
			state = after
		}
	}
	if early == 0 {
		t.Error("no innings ended in the middle of an over, so this test missed that case")
	}
}
