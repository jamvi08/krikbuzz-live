package cricket

import "cmp"

// Buckets are the ranges of runs a fan can predict for an over, lowest first.
var Buckets = []string{"0-5", "6-10", "11+"}

// BucketPoints says what each bucket is worth when an over brings this many runs:
// 10 for the right one, 3 for the one beside it, 0 for the rest.
func BucketPoints(runs int) []int {
	switch {
	case runs <= 5:
		return []int{10, 3, 0}
	case runs <= 10:
		return []int{3, 10, 3}
	}
	return []int{0, 3, 10}
}

// OverID names one over, even though the match repeats.
type OverID struct{ Loop, Innings, Over int }

func (o OverID) Compare(other OverID) int {
	return cmp.Or(cmp.Compare(o.Loop, other.Loop), cmp.Compare(o.Innings, other.Innings), cmp.Compare(o.Over, other.Over))
}

// NextOver is the next over nobody has bowled a ball of. An innings can still end
// before it comes.
func (s *State) NextOver(m *Match) OverID {
	inn := s.Current()
	switch {
	case !inn.Done && inn.Over.Number < m.Overs:
		return OverID{s.Loop, inn.Number, inn.Over.Number + 1}
	case inn.Number == 1:
		return OverID{s.Loop, 2, 1}
	}
	return OverID{s.Loop + 1, 1, 1}
}

// OpenOver finds the over someone means by an innings and a number, if it is still to
// come in this match. Once the last over is under way, that includes over 1 of the next.
func (s *State) OpenOver(m *Match, innings, over int) (id OverID, open bool) {
	next := s.NextOver(m)
	id = OverID{next.Loop, innings, over}
	return id, id == next || next.Loop == s.Loop && id.Compare(next) > 0
}

// LastOver is the last finished over of this innings, or over 0 if there is none yet.
func (s *State) LastOver() OverID {
	inn := s.Current()
	return OverID{s.Loop, inn.Number, len(inn.OverRuns)}
}

// OverEnded reports whether the last ball finished its over, by being the sixth legal
// one or by ending the innings.
func (s *State) OverEnded() bool {
	inn := s.Current()
	return inn.Over.Number > 0 && len(inn.OverRuns) == inn.Over.Number
}
