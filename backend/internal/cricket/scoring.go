package cricket

import (
	"fmt"
	"maps"
	"math"
	"slices"
	"time"
)

// The scoreboard is always worked out from the balls, never stored on its own, so
// it cannot disagree with them. The browser has the same rules in web/src/scoring.ts
// and a test checks that both give identical scoreboards for 200 matches.

// Timestamp writes a time the way browsers do: UTC, to the millisecond.
func Timestamp(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }

// OversText turns 70 legal balls into "11.4".
func OversText(balls int) string { return fmt.Sprintf("%d.%d", balls/6, balls%6) }

// RunRate is runs per six balls, to two decimals.
func RunRate(runs, balls int) float64 {
	if balls == 0 {
		return 0
	}
	return math.Round(float64(runs*600)/float64(balls)) / 100
}

func newInnings(number int, batting, bowling *Team, target *int) Innings {
	first, second := batting.Players[0].Name, batting.Players[1].Name
	return Innings{
		Number:     number,
		Batting:    batting.ID,
		Bowling:    bowling.ID,
		Batters:    []BatterLine{{Name: first}, {Name: second}},
		Bowlers:    []BowlerLine{},
		Striker:    Maybe(first),
		NonStriker: Maybe(second),
		Over:       Over{Balls: []string{}},
		OverRuns:   []int{},
		FallOf:     []WicketFall{},
		Target:     target,
	}
}

// NewLoop is a fresh match. Teams take turns batting first so repeats differ.
func NewLoop(m *Match, loop, seq int) *State {
	batting, bowling := &m.Teams[0], &m.Teams[1]
	if loop%2 == 0 {
		batting, bowling = bowling, batting
	}
	return &State{MatchID: m.ID, Loop: loop, Seq: seq, Innings: []Innings{newInnings(1, batting, bowling, nil)}, Points: map[string]int{}}
}

func startChase(m *Match, s *State) {
	first := s.Innings[0]
	target := first.Runs + 1
	s.Innings = append(s.Innings, newInnings(2, m.Team(first.Bowling), m.Team(first.Batting), &target))
}

// readyForNextBall rolls into the chase, or into the next match, when one is due.
func readyForNextBall(m *Match, s *State) *State {
	if s.Result != "" {
		return NewLoop(m, s.Loop+1, s.Seq)
	}
	if !s.Current().Done {
		return s
	}
	next := s.clone()
	startChase(m, next)
	return next
}

func (s *State) clone() *State {
	next := *s
	next.Points, next.starts = maps.Clone(s.Points), slices.Clip(s.starts)
	next.Innings = slices.Clone(s.Innings)
	for i := range next.Innings {
		inn := &next.Innings[i]
		inn.Batters = slices.Clone(inn.Batters)
		inn.Bowlers = slices.Clone(inn.Bowlers)
		inn.Over.Balls = slices.Clone(inn.Over.Balls)
		inn.OverRuns = slices.Clone(inn.OverRuns)
		inn.FallOf = slices.Clone(inn.FallOf)
	}
	return &next
}

func (inn *Innings) batter(name string) *BatterLine {
	for i := range inn.Batters {
		if inn.Batters[i].Name == name {
			return &inn.Batters[i]
		}
	}
	return nil
}

func (inn *Innings) bowler(name string) *BowlerLine {
	for i := range inn.Bowlers {
		if inn.Bowlers[i].Name == name {
			return &inn.Bowlers[i]
		}
	}
	inn.Bowlers = append(inn.Bowlers, BowlerLine{Name: name})
	return &inn.Bowlers[len(inn.Bowlers)-1]
}

func (inn *Innings) swapStrike() { inn.Striker, inn.NonStriker = inn.NonStriker, inn.Striker }

// runsRan is how many times the batters crossed, which decides who faces next.
func runsRan(b *Ball) int {
	switch b.Extra {
	case Wide:
		return b.Extras - 1
	case Bye, LegBye:
		return b.Extras
	}
	return b.RunsBat
}

// Apply returns the scoreboard after one more ball.
func Apply(m *Match, prev *State, b Ball) (*State, error) {
	var s *State
	if b.Loop == prev.Loop {
		s = prev.clone()
	} else {
		s = NewLoop(m, b.Loop, prev.Seq)
	}
	if b.Innings == 2 && len(s.Innings) == 1 {
		startChase(m, s)
	}
	inn := s.Current()

	if inn.Over.Number != b.Over {
		inn.Over = Over{Number: b.Over, Bowler: Maybe(b.Bowler), Balls: []string{}}
		s.starts = append(s.starts, start{OverID{s.Loop, inn.Number, b.Over}, maps.Clone(s.Points)})
	}
	batter := inn.batter(b.Batter)
	if batter == nil {
		return nil, fmt.Errorf("seq %d: %s is not batting", b.Seq, b.Batter)
	}
	bowler := inn.bowler(b.Bowler)

	// Runs.
	inn.Runs += b.Runs
	inn.Over.Runs += b.Runs
	inn.Partnership.Runs += b.Runs
	batter.Runs += b.RunsBat
	switch b.RunsBat {
	case 4:
		batter.Fours++
	case 6:
		batter.Sixes++
	}
	conceded := b.Runs
	switch b.Extra {
	case Wide:
		inn.Extras.Wide += b.Extras
	case NoBall:
		inn.Extras.NoBall += b.Extras
	case Bye:
		inn.Extras.Bye += b.Extras
		conceded = 0 // byes and leg-byes are not the bowler's fault
	case LegBye:
		inn.Extras.LegBye += b.Extras
		conceded = 0
	}
	bowler.Runs += conceded
	inn.Over.Conceded += conceded

	// Balls. A wide is not faced, and neither a wide nor a no-ball counts in the over.
	if b.Extra != Wide {
		batter.Balls++
		inn.Partnership.Balls++
	}
	if b.Legal {
		inn.Balls++
		bowler.Balls++
	}
	inn.Over.Balls = append(inn.Over.Balls, ballSymbol(&b))

	if runsRan(&b)%2 == 1 {
		inn.swapStrike()
	}
	if b.Wicket != nil {
		if err := inn.fall(m, &b, bowler); err != nil {
			return nil, err
		}
	}

	// A free hit lasts through wides and further no-balls until a legal ball is bowled.
	if b.Extra == NoBall {
		inn.FreeHit = true
	} else if b.Legal {
		inn.FreeHit = false
	}

	allOut := inn.Wickets == len(m.Team(inn.Batting).Players)-1
	chased := inn.Target != nil && inn.Runs >= *inn.Target
	overDone := b.Legal && inn.Balls%6 == 0
	inn.Done = allOut || chased || inn.Balls == m.Overs*6
	maiden := overDone && inn.Over.Conceded == 0
	if overDone {
		if maiden {
			bowler.Maidens++
		}
		inn.swapStrike()
	}
	if overDone || inn.Done {
		inn.OverRuns = append(inn.OverRuns, inn.Over.Runs)
	}
	if inn.Done && inn.Number == 2 {
		s.Result = Maybe(resultText(m, inn))
	}
	s.award(&b, *batter, *bowler, maiden)
	s.Seq = b.Seq
	return s, nil
}

func (inn *Innings) fall(m *Match, b *Ball, bowler *BowlerLine) error {
	w := b.Wicket
	out := inn.batter(w.Player)
	if out == nil {
		return fmt.Errorf("seq %d: %s is out but was not batting", b.Seq, w.Player)
	}
	out.Out = &Dismissal{Kind: w.Kind, Bowler: b.Bowler, Fielder: w.Fielder}
	inn.Wickets++
	if w.Kind != RunOut {
		bowler.Wickets++
	}
	inn.FallOf = append(inn.FallOf, WicketFall{inn.Wickets, inn.Runs, OversText(inn.Balls), w.Player})
	inn.Partnership = Partnership{}

	var next Maybe
	if players := m.Team(inn.Batting).Players; len(inn.Batters) < len(players) {
		name := players[len(inn.Batters)].Name
		inn.Batters = append(inn.Batters, BatterLine{Name: name})
		next = Maybe(name)
	}
	if inn.Striker == Maybe(w.Player) {
		inn.Striker = next
	} else {
		inn.NonStriker = next
	}
	return nil
}

// Plural is "1 run" but "2 runs".
func Plural(n int, word string) string { return PluralOf(n, word, word+"s") }

// PluralOf is for words that do more than add an s, such as six and sixes.
func PluralOf(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}

func resultText(m *Match, chase *Innings) string {
	batting := m.Team(chase.Batting)
	short := *chase.Target - 1 - chase.Runs
	switch {
	case short < 0:
		return batting.Name + " won by " + Plural(len(batting.Players)-1-chase.Wickets, "wicket")
	case short == 0:
		return "Match tied"
	}
	return m.Team(chase.Bowling).Name + " won by " + Plural(short, "run")
}

// ballSymbol is the short label in the "this over" strip: 0, 4, W, wd, 2wd, 4nb, 1b.
func ballSymbol(b *Ball) string {
	if b.Wicket != nil {
		return "W"
	}
	switch b.Extra {
	case Wide:
		if b.Extras > 1 {
			return fmt.Sprintf("%dwd", b.Extras)
		}
		return "wd"
	case NoBall:
		if b.RunsBat > 0 {
			return fmt.Sprintf("%dnb", b.RunsBat)
		}
		return "nb"
	case Bye:
		return fmt.Sprintf("%db", b.Extras)
	case LegBye:
		return fmt.Sprintf("%dlb", b.Extras)
	}
	return fmt.Sprint(b.RunsBat)
}

// Replay works out the scoreboard from the balls of one repeat of the match.
func Replay(m *Match, balls []Ball) (*State, error) {
	if len(balls) == 0 {
		return NewLoop(m, 1, 0), nil
	}
	state := NewLoop(m, balls[0].Loop, balls[0].Seq-1)
	for _, b := range balls {
		next, err := Apply(m, state, b)
		if err != nil {
			return nil, err
		}
		state = next
	}
	return state, nil
}
