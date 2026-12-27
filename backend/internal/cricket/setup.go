package cricket

import (
	"fmt"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

const (
	MaxOvers               = 50
	minPlayers, inAnEleven = 5, 11
)

var (
	teamID    = regexp.MustCompile(`^[a-z0-9-]{1,20}$`)
	shortName = regexp.MustCompile(`^[A-Z0-9]{2,4}$`)
)

func fits(text string, longest int) bool {
	n := utf8.RuneCountInString(text)
	// Braces are how the commentary marks a blank.
	return n >= 1 && n <= longest && !strings.ContainsAny(text, "{}<>")
}

// Check says what is wrong with a player, if anything.
func (p *Player) Check() error {
	switch {
	case !fits(p.Name, 30):
		return Refused("Every player needs a name of up to 30 characters.")
	case !slices.Contains([]string{"bat", "wk", "all", "bowl"}, p.Role):
		return Refused("Choose a role for " + p.Name + ".")
	case !slices.Contains([]string{"", "pace", "spin"}, p.Bowls):
		return Refused(p.Name + " can bowl pace, spin or nothing.")
	case p.Bowls == "" && (p.Role == "bowl" || p.Role == "all"):
		return Refused("Choose pace or spin for " + p.Name + ".")
	case p.Bowls != "" && p.Role == "wk":
		return Refused(p.Name + " cannot keep wicket and bowl.")
	}
	return nil
}

// CheckNames says what is wrong with the names of a team, if anything.
func (t *Team) CheckNames() error {
	switch {
	case !fits(t.Name, 40):
		return Refused("Give the team a name of up to 40 characters.")
	case !shortName.MatchString(t.Short):
		return Refused("The short name of " + t.Name + " needs 2 to 4 letters, such as IND.")
	}
	return nil
}

// Check says what is wrong with the way a match is set up, if anything, in words for whoever
// set it up. A match that passes can always be played to its end.
func (m *Match) Check() error {
	switch {
	case !fits(m.Title, 80):
		return Refused("Give the match a name of up to 80 characters.")
	case !fits(m.Venue, 60):
		return Refused("Say where the match is played, in up to 60 characters.")
	case m.Overs < 1 || m.Overs > MaxOvers:
		return Refused(fmt.Sprintf("A side can bat for 1 to %d overs.", MaxOvers))
	}
	names := map[string]bool{}
	for i := range m.Teams {
		t := &m.Teams[i]
		switch {
		case !fits(t.Name, 40):
			return Refused("Give both teams a name of up to 40 characters.")
		case !shortName.MatchString(t.Short):
			return Refused("The short name of " + t.Name + " needs 2 to 4 letters, such as IND.")
		case !teamID.MatchString(t.ID):
			return Refused("The id of " + t.Name + " is not valid.")
		case len(t.Players) < minPlayers || len(t.Players) > inAnEleven:
			return Refused(fmt.Sprintf("%s needs %d to %d players.", t.Name, minPlayers, inAnEleven))
		}
		bowlers, keepers := 0, 0
		for _, p := range t.Players {
			key := strings.ToLower(p.Name)
			switch {
			case !fits(p.Name, 30):
				return Refused("Every player of " + t.Name + " needs a name of up to 30 characters.")
			case names[key]:
				return Refused(p.Name + " is in this match twice. Every player needs a name of their own.")
			}
			if err := p.Check(); err != nil {
				return err
			}
			names[key] = true
			if p.Role == "wk" {
				keepers++
			}
			if p.Bowls != "" {
				bowlers++
			}
		}
		if keepers != 1 {
			return Refused(t.Name + " needs exactly one wicket-keeper.")
		}
		if bowlers < 2 {
			return Refused(t.Name + " needs at least two players who can bowl.")
		}
	}
	a, b := &m.Teams[0], &m.Teams[1]
	if a.ID == b.ID || a.Short == b.Short || strings.EqualFold(a.Name, b.Name) {
		return Refused("The two teams need different names and short names.")
	}
	return nil
}

// SameScoreboard says whether two matches look the same to a fan who follows the score.
func (m *Match) SameScoreboard(other *Match) bool { return reflect.DeepEqual(m, other) }

// Allows says whether m can take the place of was, the way the match was set up when balls,
// those of the current repeat, were bowled. What has been played stays as it is: only what is
// still to come can change.
func (m *Match) Allows(was *Match, balls []Ball) error {
	if len(balls) == 0 {
		return nil
	}
	if m.Teams[0].ID != was.Teams[0].ID || m.Teams[1].ID != was.Teams[1].ID {
		return Refused("The match has started, so the teams cannot be swapped or replaced.")
	}
	const over = "That does not fit what has already been played."
	state, before := NewLoop(m, balls[0].Loop, balls[0].Seq-1), NewLoop(was, balls[0].Loop, balls[0].Seq-1)
	for _, b := range balls {
		ready := readyForNextBall(m, state)
		inn := ready.Current()
		batting, bowling := m.Team(inn.Batting), m.Team(inn.Bowling)
		for _, name := range []string{b.Batter, b.NonStriker} {
			if !batting.has(name) {
				return Refused(name + " has already played, so that name has to stay. A copy of the match can have other players.")
			}
		}
		fielder := b.Bowler
		if b.Wicket != nil && b.Wicket.Fielder != "" && bowling.has(b.Bowler) {
			fielder = string(b.Wicket.Fielder)
		}
		if !bowling.has(fielder) {
			return Refused(fielder + " has already played, so that name has to stay. A copy of the match can have other players.")
		}
		if ready.Loop != b.Loop || inn.Number != b.Innings || string(inn.Striker) != b.Batter || string(inn.NonStriker) != b.NonStriker {
			return Refused(over)
		}
		var err error
		if state, err = Apply(m, ready, b); err != nil {
			return Refused(over)
		}
		if before, err = Apply(was, before, b); err != nil {
			return err
		}
	}
	if state.Current().Done != before.Current().Done {
		return Refused(over)
	}
	return nil
}
