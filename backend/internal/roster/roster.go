// Package roster is about players beyond a single match: who they are, what they did in every
// match, and reading both from files that the admin uploads. It knows nothing about databases.
package roster

import (
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

const (
	MaxTeams = 60
	MaxSquad = 40

	maxFacts = 12
	oldest   = "1850-01-01"
	day      = "2006-01-02"
)

// Fact is something about a player that we have no field for, such as a nickname.
type Fact struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

type Player struct {
	ID     string `json:"id"`
	TeamID string `json:"teamId"`
	Name   string `json:"name"`
	Role   string `json:"role"`  // bat, wk, all or bowl
	Bowls  string `json:"bowls"` // pace, spin or nothing
	Photo  string `json:"photo"` // the id of a picture, or empty
	Shirt  *int   `json:"shirt"`
	Born   string `json:"born"` // 1998-04-23, or empty
	Home   string `json:"home"`
	Bats   string `json:"bats"`  // right, left or empty
	Style  string `json:"style"` // of bowling, in words
	About  string `json:"about"`
	Facts  []Fact `json:"facts"`
	// Playing: in the eleven, and not on the bench. It is set for the whole team at once.
	Playing bool `json:"playing"`
}

type Team struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Short   string   `json:"short"`
	Photo   string   `json:"photo"`
	Details *Details `json:"details,omitempty"`
	Players []Player `json:"players,omitempty"`
}

// IDs returns the ids of everybody in the team.
func (t *Team) IDs() []string {
	ids := make([]string, len(t.Players))
	for i, p := range t.Players {
		ids[i] = p.ID
	}
	return ids
}

// Details are what there is to say about a team.
type Details struct {
	About   string `json:"about"`
	Ground  string `json:"ground"`
	City    string `json:"city"`
	Coach   string `json:"coach"`
	Founded *int   `json:"founded"` // a year
	Captain string `json:"captain"` // the id of a player, or empty
	Facts   []Fact `json:"facts"`
}

// Score is what a player did in one match.
type Score struct {
	ID int64 `json:"id"`
	// MatchID is empty for a match that was not played here, but uploaded.
	MatchID cricket.Maybe `json:"matchId"`
	At      string        `json:"at"` // for an uploaded one, only the day counts
	Title   string        `json:"title"`
	Against string        `json:"against"`
	Result  string        `json:"result"`

	Runs  *int   `json:"runs"`  // null if they did not bat
	Balls *int   `json:"balls"` // null if nobody counted
	Fours int    `json:"fours"`
	Sixes int    `json:"sixes"`
	Out   string `json:"out"` // how, or empty for not out

	Bowled   *int `json:"bowled"` // legal balls, null if they did not bowl
	Maidens  int  `json:"maidens"`
	Conceded int  `json:"conceded"`
	Wickets  int  `json:"wickets"`

	Catches   int `json:"catches"`
	Stumpings int `json:"stumpings"`
	RunOuts   int `json:"runOuts"`
}

// Tidy trims a text and leaves out what cannot be seen. With lines it keeps the ends of lines.
func Tidy(text string, lines bool) string {
	text = strings.ReplaceAll(norm.NFC.String(text), "\r\n", "\n")
	text = strings.Map(func(r rune) rune {
		switch {
		case r == '\n' && lines:
			return r
		case unicode.IsSpace(r):
			return ' '
		case unicode.IsControl(r) || r == '\uFEFF' || r == unicode.ReplacementChar:
			return -1
		}
		return r
	}, text)
	if !lines {
		text = strings.Join(strings.Fields(text), " ")
	}
	return strings.TrimSpace(text)
}

func refused(format string, args ...any) error { return cricket.Refused(fmt.Sprintf(format, args...)) }

// Clean tidies what somebody typed about a player, and says what is wrong with it, if anything.
func (p *Player) Clean() error {
	p.Name, p.Home, p.Style, p.About = Tidy(p.Name, false), Tidy(p.Home, false), Tidy(p.Style, false), Tidy(p.About, true)
	if err := (&cricket.Player{Name: p.Name, Role: p.Role, Bowls: p.Bowls}).Check(); err != nil {
		return err
	}
	switch {
	case p.Shirt != nil && (*p.Shirt < 0 || *p.Shirt > 999):
		return refused("The shirt number of %s can be 0 to 999.", p.Name)
	case p.Born != "" && !isDay(p.Born):
		return refused("The birthday of %s is not a date in the past.", p.Name)
	case !slices.Contains([]string{"", "right", "left"}, p.Bats):
		return refused("%s can bat right or left.", p.Name)
	case long(p.Home, 60):
		return refused("Keep the home town of %s under 60 characters.", p.Name)
	case long(p.Style, 40):
		return refused("Keep the bowling style of %s under 40 characters.", p.Name)
	case long(p.About, 600):
		return refused("Keep the text about %s under 600 characters.", p.Name)
	}
	var err error
	p.Facts, err = cleanFacts(p.Facts, p.Name)
	return err
}

func cleanFacts(facts []Fact, name string) ([]Fact, error) {
	clean, labels := []Fact{}, map[string]bool{}
	for _, f := range facts {
		f = Fact{Tidy(f.Label, false), Tidy(f.Value, false)}
		key := strings.ToLower(f.Label)
		switch {
		case f.Value == "": // an empty line of the form
			continue
		case f.Label == "":
			return nil, refused("Say what “%s” is.", f.Value)
		case long(f.Label, 30) || long(f.Value, 80):
			return nil, refused("“%s” of %s is too long: 30 characters for what it is, and 80 for the rest.", f.Label, name)
		case labels[key]:
			return nil, refused("“%s” is there twice for %s.", f.Label, name)
		}
		clean, labels[key] = append(clean, f), true
	}
	if len(clean) > maxFacts {
		return nil, refused("There can be %d more details about %s.", maxFacts, name)
	}
	return clean, nil
}

// Clean tidies what somebody typed about a team, and says what is wrong with it, if anything.
func (d *Details) Clean() (err error) {
	d.About, d.Ground, d.City, d.Coach = Tidy(d.About, true), Tidy(d.Ground, false), Tidy(d.City, false), Tidy(d.Coach, false)
	switch {
	case long(d.About, 1000):
		return refused("Keep the text about the team under 1000 characters.")
	case long(d.Ground, 60) || long(d.City, 60) || long(d.Coach, 60):
		return refused("Keep the home ground, the city and the coach under 60 characters each.")
	case d.Founded != nil && (*d.Founded < 1700 || *d.Founded > time.Now().Year()):
		return refused("The year the team was founded has to be from 1700 until now.")
	}
	d.Facts, err = cleanFacts(d.Facts, "the team")
	return err
}

func long(text string, most int) bool { return utf8.RuneCountInString(text) > most }

// isDay says whether this is a day that has come.
func isDay(text string) bool {
	_, err := time.Parse(day, text)
	// It is tomorrow already somewhere.
	return err == nil && text >= oldest && text <= time.Now().UTC().Add(14*time.Hour).Format(day)
}

// Clean tidies the names of a team, and says what is wrong with them, if anything.
func (t *Team) Clean() error {
	t.Name, t.Short = Tidy(t.Name, false), strings.ToUpper(Tidy(t.Short, false))
	return (&cricket.Team{Name: t.Name, Short: t.Short}).CheckNames()
}

// Slug makes a name fit for an address: "Ishaan Velkar" becomes ishaan-velkar.
func Slug(name string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(strings.ToLower(name)) {
		switch {
		case r >= 'a' && r <= 'z' || r >= '0' && r <= '9':
			b.WriteRune(r)
		case unicode.Is(unicode.Mn, r): // an accent
		case b.Len() > 0 && !strings.HasSuffix(b.String(), "-"):
			b.WriteByte('-')
		}
	}
	if slug := strings.Trim(b.String(), "-"); slug != "" {
		return slug
	}
	return "player"
}

// kinds of getting out, in words.
var kinds = map[string]string{
	cricket.Bowled: "bowled", cricket.Caught: "caught", cricket.LBW: "lbw", cricket.RunOut: "run out", cricket.Stumped: "stumped",
}

// ScoresOf works out what everybody did in a match, from its scoreboard. Whoever has no page is
// left out.
func ScoresOf(m *cricket.Match, s *cricket.State) map[string]*Score {
	byName, byID := map[string]*Score{}, map[string]*Score{}
	for i, team := range m.Teams {
		for _, p := range team.Players {
			score := &Score{Against: m.Teams[1-i].Name}
			byName[p.Name] = score
			if p.ID != "" {
				byID[p.ID] = score
			}
		}
	}
	at := func(name string) *Score {
		if score := byName[name]; score != nil {
			return score
		}
		return &Score{} // never read
	}
	for _, inn := range s.Innings {
		for _, b := range inn.Batters {
			score := at(b.Name)
			score.Runs, score.Balls, score.Fours, score.Sixes = &b.Runs, &b.Balls, b.Fours, b.Sixes
			if b.Out == nil {
				continue
			}
			score.Out = kinds[b.Out.Kind]
			switch fielder := at(string(b.Out.Fielder)); b.Out.Kind {
			case cricket.Caught:
				fielder.Catches++
			case cricket.Stumped:
				fielder.Stumpings++
			case cricket.RunOut:
				fielder.RunOuts++
			}
		}
		for _, b := range inn.Bowlers {
			score := at(b.Name)
			score.Bowled, score.Maidens, score.Conceded, score.Wickets = &b.Balls, b.Maidens, b.Runs, b.Wickets
		}
	}
	return byID
}
