package cricket

import "slices"

// My Five: a fan picks five players of the match and earns what those do from then on. The
// points of a player come from the balls, like the rest of the scoreboard, and the browser has
// the same rules in web/src/scoring.ts.

const (
	pointsFour    = 1 // on top of the runs
	pointsSix     = 2
	pointsFifty   = 8
	pointsHundred = 16
	pointsDuck    = -2 // out without a run
	pointsWicket  = 20
	pointsDirect  = 8  // bowled or lbw: nobody helped
	pointsThree   = 8  // the third wicket of a bowler
	pointsDot     = 1  // a legal ball that brings nothing
	pointsMaiden  = 12 // an over without a run off the bowler
	pointsCatch   = 8
	pointsRunOut  = 12 // for the fielder, and for a stumping
)

func (s *State) earn(name string, points int) {
	if points != 0 && name != "" {
		s.Points[name] += points
	}
}

// award gives out the points for a ball. Everything else about it is on the scoreboard already.
func (s *State) award(b *Ball, batter BatterLine, bowler BowlerLine, maiden bool) {
	s.earn(b.Batter, b.RunsBat)
	switch b.RunsBat {
	case 4:
		s.earn(b.Batter, pointsFour)
	case 6:
		s.earn(b.Batter, pointsSix)
	}
	reached := func(runs int) bool { return batter.Runs >= runs && batter.Runs-b.RunsBat < runs }
	if reached(50) {
		s.earn(b.Batter, pointsFifty)
	}
	if reached(100) {
		s.earn(b.Batter, pointsHundred)
	}
	if b.Legal && b.Runs == 0 {
		s.earn(b.Bowler, pointsDot)
	}
	if maiden {
		s.earn(b.Bowler, pointsMaiden)
	}
	if b.Wicket == nil {
		return
	}
	if s.Current().batter(b.Wicket.Player).Runs == 0 {
		s.earn(b.Wicket.Player, pointsDuck)
	}
	fielder := string(b.Wicket.Fielder)
	switch b.Wicket.Kind {
	case Bowled, LBW:
		s.earn(b.Bowler, pointsDirect)
	case Caught:
		s.earn(fielder, pointsCatch)
	case Stumped, RunOut:
		s.earn(fielder, pointsRunOut)
	}
	if b.Wicket.Kind != RunOut {
		s.earn(b.Bowler, pointsWicket)
		if bowler.Wickets == 3 {
			s.earn(b.Bowler, pointsThree)
		}
	}
}

// start is what every player had when an over began.
type start struct {
	over   OverID
	points map[string]int
}

// Base is what every player had when a five that counts from an over began to count. It is nil
// if that is still to come. If the innings ended before the over, it counts from the next one.
func (s *State) Base(from OverID) map[string]int {
	for _, begun := range s.starts {
		if begun.over.Compare(from) >= 0 {
			return begun.points
		}
	}
	return nil
}

// Worth is what the players have earned since the start of each over, one line for every over
// and player: what the database needs to add up all fives at once.
type Worth struct {
	Innings, Over []int
	Player        []string
	Points        []int
}

func (s *State) Worth(m *Match) (w Worth) {
	for innings := 1; innings <= 2; innings++ {
		for over := 1; over <= m.Overs; over++ {
			base := s.Base(OverID{s.Loop, innings, over})
			if base == nil {
				return w
			}
			for name, points := range s.Points {
				if earned := points - base[name]; earned != 0 {
					w.Innings, w.Over = append(w.Innings, innings), append(w.Over, over)
					w.Player, w.Points = append(w.Player, name), append(w.Points, earned)
				}
			}
		}
	}
	return w
}

// Has says whether somebody plays in this match.
func (m *Match) Has(name string) bool { return m.Teams[0].has(name) || m.Teams[1].has(name) }

// FiveStart is the over from which a five counts that is picked now: the next one. Where the
// match is played again and this one is nearly over, that is the start of the next.
func (s *State) FiveStart(m *Match, repeats bool) OverID {
	next := s.NextOver(m)
	if repeats && next.Loop == s.Loop && next.Innings == 2 && next.Over > m.Overs-m.Overs/4 {
		return OverID{s.Loop + 1, 1, 1}
	}
	return next
}

const (
	fiveSize    = 5
	fivePerTeam = 3
	// Captains earn double, and vice-captains one and a half times as much.
	captainTimes, viceTimes = 2, 1.5
)

type Five struct {
	Players []string `json:"players"`
	Captain string   `json:"captain"`
	Vice    string   `json:"vice"`
}

// Check says what is wrong with a five, if anything.
func (f *Five) Check(m *Match) error {
	if len(f.Players) != fiveSize {
		return Refused("Pick five players.")
	}
	from := map[string]int{}
	for i, name := range f.Players {
		if slices.Contains(f.Players[:i], name) {
			return Refused("Pick five different players.")
		}
		if !m.Has(name) {
			return Refused("There is a player in your five who is not in this match.")
		}
		side := m.Teams[0].ID
		if m.Teams[1].has(name) {
			side = m.Teams[1].ID
		}
		if from[side]++; from[side] > fivePerTeam {
			return Refused("Pick three players at most from one team.")
		}
	}
	if !slices.Contains(f.Players, f.Captain) || !slices.Contains(f.Players, f.Vice) || f.Captain == f.Vice {
		return Refused("Pick a captain and a vice-captain from your five.")
	}
	return nil
}

// Earned adds up what a five has earned since base.
func (f *Five) Earned(points, base map[string]int) (sum float64) {
	for _, name := range f.Players {
		times := 1.0
		switch name {
		case f.Captain:
			times = captainTimes
		case f.Vice:
			times = viceTimes
		}
		sum += times * float64(points[name]-base[name])
	}
	return sum
}

// How many points someone in this place of the batting order tends to get for batting in a T20.
var battingWorth = []float64{36, 35, 33, 30, 25, 18, 13, 7, 4, 3, 2}

// Rival picks the five that a fan plays against, for the rest of the match from an over on. It
// looks at who can still bat and bowl, like a fan would, and then follows its gut a little.
func Rival(m *Match, s *State, from OverID, rng Rng) Five {
	if s.Loop != from.Loop {
		s = NewLoop(m, from.Loop, s.Seq)
	}
	first := s.Innings[0]
	type choice struct {
		name string
		team string
		hope float64
	}
	var all []choice
	for t := range m.Teams {
		team := &m.Teams[t]
		// How much there is still to come of the innings in which they bat, and in which they bowl.
		bat, bowl := s.left(m, team.ID == first.Batting), s.left(m, team.ID != first.Batting)
		for place, p := range team.Players {
			hope := 5 * bowl // catches
			if s.canBat(team, p.Name) {
				hope += bat * battingWorth[min(place, len(battingWorth)-1)]
			}
			switch {
			case p.Role == "bowl":
				hope += 48 * bowl
			case p.Bowls != "":
				hope += 24 * bowl
			}
			all = append(all, choice{p.Name, team.ID, hope * (0.2 + 1.6*rng())})
		}
	}
	slices.SortStableFunc(all, func(a, b choice) int {
		if a.hope > b.hope {
			return -1
		}
		return 1
	})
	var five Five
	from3 := map[string]int{}
	for _, c := range all {
		if from3[c.team] < fivePerTeam && len(five.Players) < fiveSize {
			from3[c.team]++
			five.Players = append(five.Players, c.name)
		}
	}
	five.Captain, five.Vice = five.Players[0], five.Players[1]
	return five
}

// left is how much of an innings is still to be played, from 1 for all of it to 0.
func (s *State) left(m *Match, firstInnings bool) float64 {
	switch {
	case firstInnings && len(s.Innings) == 2:
		return 0
	case !firstInnings && len(s.Innings) == 1:
		return 1
	}
	inn := s.Current()
	if inn.Done {
		return 0
	}
	return 1 - float64(inn.Balls)/float64(m.Overs*6)
}

func (s *State) canBat(team *Team, name string) bool {
	for _, inn := range s.Innings {
		if inn.Batting == team.ID {
			line := inn.batter(name)
			return !inn.Done && (line == nil || line.Out == nil)
		}
	}
	return true
}

// PointsAfter is what every player earned in one repeat of the match.
func PointsAfter(m *Match, balls []Ball) (map[string]int, error) {
	state, err := Replay(m, balls)
	if err != nil {
		return nil, err
	}
	return state.Points, nil
}
