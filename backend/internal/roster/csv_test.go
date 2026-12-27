package roster

import (
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"golang.org/x/text/encoding/charmap"
	"golang.org/x/text/encoding/unicode"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

func ptr[T any](v T) *T { return &v }

func mustRead(t *testing.T, data string) *File {
	t.Helper()
	f, err := Read([]byte(data))
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func said(problems []Problem) (list []string) {
	for _, p := range problems {
		list = append(list, fmt.Sprintf("%d: %s", p.Line, p.Text))
	}
	return list
}

func TestReadPlayers(t *testing.T) {
	t.Parallel()
	f := mustRead(t, `Team, Player Name ,Playing Role,Bowling Style,Jersey No.,DOB,Birthplace,Batting Style,Bio,IPL Price,Nickname
Kaveri Cranes,Arvind Selvam,Batsman,,#7,23/04/1998,Madurai,Right-hand bat,"Opens, and stays.
Loves the pull.",12 crore,Rocket

Kaveri Cranes,Prakash Vaidyan,Bowler,Right-arm off break,,1999-1-02,,LHB,,,-
`)
	want := []PlayerLine{
		{Line: 2, Team: "Kaveri Cranes", Name: "Arvind Selvam", Role: ptr("bat"), Shirt: ptr(ptr(7)), Born: ptr("1998-04-23"), Home: ptr("Madurai"),
			Bats: ptr("right"), About: ptr("Opens, and stays.\nLoves the pull."), Facts: []Fact{{"IPL Price", "12 crore"}, {"Nickname", "Rocket"}}},
		{Line: 5, Team: "Kaveri Cranes", Name: "Prakash Vaidyan", Role: ptr("bowl"), Bowls: ptr("spin"), Style: ptr("Right-arm off break"),
			Born: ptr("1999-01-02"), Bats: ptr("left"), Facts: []Fact{{"Nickname", ""}}},
	}
	// 1999-1-02 is not one of the ways to write a date.
	if len(f.Problems) != 1 || f.Problems[0].Line != 5 || !strings.Contains(f.Problems[0].Text, "1999-1-02") {
		t.Errorf("problems: %q", said(f.Problems))
	}
	want[1].Born = nil
	if !reflect.DeepEqual(f.Players, want) {
		t.Errorf("read\n%+v\nwant\n%+v", f.Players, want)
	}
	if f.Kind != Players || !slices.Equal(f.Extra, []string{"IPL Price", "Nickname"}) {
		t.Errorf("%s with %q", f.Kind, f.Extra)
	}
}

func TestReadScores(t *testing.T) {
	t.Parallel()
	f := mustRead(t, `Date;Player;Match;Opponent;Runs;BF;4s;6s;How out;Overs;Runs conceded;Wkts;Catches;Umpire
30-Nov-2025;Arvind Selvam;Village Cup;Thar Falcons;45*;30;4;2;;;;;1;Someone
1/12/2025;Arvind Selvam;;Thar Falcons;12;;;;c Sharma b Rao;3.2;24;2;;
2025-12-02;Arvind Selvam;Final;;DNB;;;;;4;18;;;
`)
	if len(f.Problems) > 0 || f.Kind != Scores || !slices.Equal(f.Ignored, []string{"Umpire"}) {
		t.Fatalf("%s, problems %q, ignored %q", f.Kind, said(f.Problems), f.Ignored)
	}
	want := []Score{
		{At: "2025-11-30", Title: "Village Cup", Against: "Thar Falcons", Runs: ptr(45), Balls: ptr(30), Fours: 4, Sixes: 2, Catches: 1},
		{At: "2025-12-01", Title: "Match against Thar Falcons", Against: "Thar Falcons", Runs: ptr(12), Out: "caught", Bowled: ptr(20), Conceded: 24, Wickets: 2},
		{At: "2025-12-02", Title: "Final", Bowled: ptr(24), Conceded: 18},
	}
	for i, line := range f.Scores {
		if !reflect.DeepEqual(line.Score, want[i]) {
			t.Errorf("line %d\n%+v\nwant\n%+v", line.Line, line.Score, want[i])
		}
	}
}

// Every mistake is named, with the line in which it is.
func TestProblemsInAFile(t *testing.T) {
	t.Parallel()
	tomorrow := time.Now().Add(72 * time.Hour).Format("2006-01-02")
	for _, c := range []struct{ file, want string }{
		{"team,name\n,Rao", "2: The team is missing."},
		{"team,name\nA team,", "2: The name is missing."},
		{"team,name,role\nA,B,umpire", "2: The role “umpire” is not one of: batter, wicket-keeper, all-rounder, bowler."},
		{"team,name,bowls\nA,B,well", "2: “well” is not a way to bowl. Write pace, spin or no."},
		{"team,name,born\nA,B," + tomorrow, "2: “" + tomorrow + "” is not a date in the past. Write it like 1998-04-23 or 23/04/1998."},
		{"team,name,born\nA,B,04/23/1998", "2: “04/23/1998” is not a date in the past. Write it like 1998-04-23 or 23/04/1998."},
		{"team,name,shirt\nA,B,12a", "2: The shirt number “12a” is not a number from 0 to 999."},
		{"team,name,bats\nA,B,both", "2: “both” is not a hand to bat with. Write right or left."},
		{"team,name\nA,B,C", "2: There are more cells than headings. Is there a comma in a text? Then put the text in quotes."},
		{"date,player,match\n,Rao,Cup", "2: The date is missing."},
		{"date,player,match\n2025-01-01,,Cup", "2: The player is missing."},
		{"date,player,match\n2025-01-01,Rao,", "2: Say which match it was, or against whom."},
		{"date,player,match,runs\n2025-01-01,Rao,Cup,many", "2: “many” is not a number of runs. Write 45, or 45* for not out. Leave it empty if they did not bat."},
		{"date,player,match,runs\n2025-01-01,Rao,Cup,-5", "2: “-5” is not a number of runs. Write 45, or 45* for not out. Leave it empty if they did not bat."},
		{"date,player,match,runs,fours\n2025-01-01,Rao,Cup,7,2", "2: 2 fours and 0 sixes are more than 7 runs."},
		{"date,player,match,balls\n2025-01-01,Rao,Cup,7", "2: The runs are missing."},
		{"date,player,match,wickets\n2025-01-01,Rao,Cup,3", "2: The overs are missing."},
		{"date,player,match,overs\n2025-01-01,Rao,Cup,3.7", "2: “3.7” is not a number of overs. Write 4, or 3.2 for three overs and two balls."},
		{"date,player,match,overs,maidens\n2025-01-01,Rao,Cup,3.5,4", "2: There cannot be more maidens than overs."},
		{"date,player,match,overs,wickets\n2025-01-01,Rao,Cup,4,11", "2: “11” in the column “wickets” is not a number from 0 to 10."},
	} {
		if got := said(mustRead(t, c.file).Problems); !slices.Equal(got, []string{c.want}) {
			t.Errorf("%q\n got %q\nwant %q", c.file, got, c.want)
		}
	}
	for file, want := range map[string]string{
		"":                               "empty",
		"\n\n,,\n":                       "empty",
		"PK\x03\x04something":            "Excel or Numbers",
		"name,role\nRao,bat":             "has to name the columns",
		"Rao,bat,7\nSen,bowl,8":          "has to name the columns",
		"team,name":                      "nothing below",
		"team,name,player\nA,B,C":        "two columns for the same thing",
		"date,player,runs\n2025-01-01,B": "“match” or “against”",
		"team,name\nA,B\x00":             "not a CSV",
		"team,name" + strings.Repeat("\nA,B", maxLines+1): "more than 2000 lines",
	} {
		if _, err := Read([]byte(file)); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%.30q: %v, want something with %q", file, err, want)
		} else if _, ok := err.(cricket.Refused); !ok {
			t.Errorf("%.30q: %T is not something to show", file, err)
		}
	}
}

// The same file, as different programs write it.
func TestManyKindsOfFile(t *testing.T) {
	t.Parallel()
	const plain = "team,name,role,about\r\nThar Falcons,Zoë Müller,batter,\"Said: \"\"go\"\"\"\r\n"
	want := mustRead(t, plain).Players
	if len(want) != 1 || want[0].Name != "Zoë Müller" || *want[0].About != `Said: "go"` {
		t.Fatalf("read %+v", want)
	}
	windows, err := charmap.Windows1252.NewEncoder().String(plain)
	if err != nil {
		t.Fatal(err)
	}
	wide, _ := unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewEncoder().String(strings.ReplaceAll(plain, ",", "\t"))
	for name, file := range map[string]string{
		"with a mark in front": "\uFEFF" + plain, "semicolons": strings.ReplaceAll(plain, ",", ";"), "tabs": strings.ReplaceAll(plain, ",", "\t"),
		"old Windows": windows, "UTF-16": wide, "ends of lines": strings.ReplaceAll(plain, "\r\n", "\n"),
	} {
		if got := mustRead(t, file).Players; !reflect.DeepEqual(got, want) {
			t.Errorf("%s: read %+v", name, got)
		}
	}
	note := mustRead(t, "sep=;\r\n"+strings.ReplaceAll(plain, ",", ";")).Players
	if len(note) != 1 || note[0].Line != 3 || note[0].Name != "Zoë Müller" {
		t.Errorf("with a note for Excel: %+v", note)
	}
}

// What we write can be read again and means the same. A text that Excel would take for a
// formula is covered on the way out.
func TestWhatWeWriteComesBack(t *testing.T) {
	t.Parallel()
	team := Team{Name: "Thar Falcons", Short: "THA", Players: []Player{
		{Name: "Udai Rathore", Role: "bat", Bats: "left", Shirt: ptr(0), Born: "1998-04-23", Home: "Jaipur, Rajasthan", About: "Two\nlines", Facts: []Fact{{"Nickname", "=1+1"}}},
		{Name: "Bhanu Deora", Role: "bowl", Bowls: "pace", Style: "Right-arm fast", Facts: []Fact{{"Idol", "@someone"}}},
	}}
	file := WritePlayers([]Team{team})
	if !strings.Contains(string(file), "'=1+1") {
		t.Errorf("Excel would work this out:\n%s", file)
	}
	f := mustRead(t, string(file))
	if len(f.Problems) > 0 || len(f.Players) != 2 {
		t.Fatalf("problems %q", said(f.Problems))
	}
	one, two := f.Players[0], f.Players[1]
	if *one.Role != "bat" || **one.Shirt != 0 || *one.Born != "1998-04-23" || *one.About != "Two\nlines" || !reflect.DeepEqual(one.Facts, team.Players[0].Facts) {
		t.Errorf("the first came back as %+v", one)
	}
	if *two.Style != "Right-arm fast" || *two.Bowls != "pace" || two.Shirt != nil || !reflect.DeepEqual(two.Facts, team.Players[1].Facts) {
		t.Errorf("the second came back as %+v", two)
	}

	scores := []ScoreLine{
		{Player: "Udai Rathore", Team: "Thar Falcons", Score: Score{At: "2025-11-30", Title: "Cup", Against: "KAV", Result: "Won", Runs: ptr(45), Balls: ptr(30), Fours: 4}},
		{Player: "Bhanu Deora", Team: "Thar Falcons", Score: Score{At: "2025-11-30", Title: "Cup", Runs: ptr(0), Out: "run out", Bowled: ptr(20), Conceded: 3, Wickets: 1, RunOuts: 1}},
	}
	back := mustRead(t, string(WriteScores(scores)))
	for i := range scores {
		scores[i].Line = i + 2
	}
	if len(back.Problems) > 0 || !reflect.DeepEqual(back.Scores, scores) {
		t.Errorf("problems %q, scores came back as\n%+v\nwant\n%+v", said(back.Problems), back.Scores, scores)
	}
}

func TestHowOut(t *testing.T) {
	t.Parallel()
	for value, want := range map[string]string{
		"": "out", "not out": "", "Not Out": "", "NO": "", "yes": "out", "c Sharma b Rao": "caught", "c&b Rao": "caught", "c & b Rao": "caught", "Caught": "caught",
		"st Sen b Rao": "stumped", "lbw b Rao": "lbw", "b Rao": "bowled", "bowled": "bowled", "run out (Sen)": "run out", "hit wicket": "hit wicket", "retired hurt": "retired hurt",
	} {
		if got := howOut(value); got != want {
			t.Errorf("%q is %q, want %q", value, got, want)
		}
	}
}

func TestCleanPlayer(t *testing.T) {
	t.Parallel()
	good := Player{Name: "  Udai   Rathore\x00", Role: "bat", About: " a\r\nb ", Facts: []Fact{{"", ""}, {" Idol ", " Someone "}}}
	if err := good.Clean(); err != nil || good.Name != "Udai Rathore" || good.About != "a\nb" || !reflect.DeepEqual(good.Facts, []Fact{{"Idol", "Someone"}}) {
		t.Errorf("%v %+v", err, good)
	}
	for want, change := range map[string]func(p *Player){
		"needs a name":    func(p *Player) { p.Name = " " },
		"up to 30":        func(p *Player) { p.Name = strings.Repeat("a", 31) },
		"Choose a role":   func(p *Player) { p.Role = "" },
		"keep wicket":     func(p *Player) { p.Role, p.Bowls = "wk", "pace" },
		"not a date":      func(p *Player) { p.Born = "2999-01-01" },
		"0 to 999":        func(p *Player) { p.Shirt = ptr(1000) },
		"right or left":   func(p *Player) { p.Bats = "both" },
		"under 600":       func(p *Player) { p.About = strings.Repeat("ü", 601) },
		"there twice":     func(p *Player) { p.Facts = []Fact{{"Idol", "A"}, {"idol", "B"}} },
		"Say what “B” is": func(p *Player) { p.Facts = []Fact{{"", "B"}} },
		"12 more details": func(p *Player) {
			p.Facts = nil
			for i := range 13 {
				p.Facts = append(p.Facts, Fact{fmt.Sprint(i), "x"})
			}
		},
		"is too long":        func(p *Player) { p.Facts = []Fact{{"Idol", strings.Repeat("x", 81)}} },
		"home town of Udai ": func(p *Player) { p.Home = strings.Repeat("x", 61) },
	} {
		p := Player{Name: "Udai Rathore", Role: "bat"}
		change(&p)
		if err := p.Clean(); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%v, want something with %q", err, want)
		}
	}
}

func TestSlug(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]string{
		"Ishaan Velkar": "ishaan-velkar", "Zoë O’Neil-Müller": "zoe-o-neil-muller", "विराट": "player", "  A.  B. ": "a-b", "R11": "r11",
	} {
		if got := Slug(name); got != want {
			t.Errorf("%q is %q, want %q", name, got, want)
		}
	}
}

// Everybody's scores together are the scoreboard.
func TestScoresOfAMatch(t *testing.T) {
	t.Parallel()
	m := cricket.DemoMatch()
	for i := range m.Teams {
		for j := range m.Teams[i].Players {
			m.Teams[i].Players[j].ID = Slug(m.Teams[i].Players[j].Name)
		}
	}
	m.Teams[0].Players[10].ID = "" // has no page
	state, seed := cricket.NewLoop(m, 1, 0), uint32(7)
	for state.Result == "" {
		_, next, err := cricket.Simulate(m, state, func() float64 { seed = seed*1664525 + 1013904223; return float64(seed) / (1 << 32) }, time.Unix(0, 0))
		if err != nil {
			t.Fatal(err)
		}
		state = next
	}
	scores := ScoresOf(m, state)
	if len(scores) != 21 {
		t.Fatalf("%d scores, want one for everybody with a page", len(scores))
	}
	var caught, out, fielded int
	for i := range state.Innings {
		for _, b := range state.Innings[i].Batters {
			s := scores[Slug(b.Name)]
			if s == nil {
				continue
			}
			if *s.Runs != b.Runs || *s.Balls != b.Balls || s.Fours != b.Fours || s.Sixes != b.Sixes || (s.Out == "") != (b.Out == nil) {
				t.Errorf("%s: %+v, on the scoreboard %+v", b.Name, s, b)
			}
			if b.Out != nil && b.Out.Fielder != "" {
				out++
			}
		}
		for _, b := range state.Innings[i].Bowlers {
			if s := scores[Slug(b.Name)]; s != nil && (*s.Bowled != b.Balls || s.Conceded != b.Runs || s.Wickets != b.Wickets || s.Maidens != b.Maidens) {
				t.Errorf("%s: %+v, on the scoreboard %+v", b.Name, s, b)
			}
		}
	}
	for _, s := range scores {
		caught += s.Catches
		fielded += s.Catches + s.Stumpings + s.RunOuts
	}
	if caught == 0 || fielded > out+1 || fielded < out-3 {
		t.Errorf("%d catches, %d out with a fielder, and %d of them given to somebody", caught, out, fielded)
	}
	if s := scores["ishaan-velkar"]; s.Against != "Deccan Dynamos" {
		t.Errorf("played against %q", s.Against)
	}
}
