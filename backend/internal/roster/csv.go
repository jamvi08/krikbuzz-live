package roster

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/encoding/charmap"
	utf16 "golang.org/x/text/encoding/unicode"
)

// Files come from Excel, Google Sheets and Numbers, in English or not, so this is patient with
// how a thing is written. It is strict about what it means: a cell it does not understand is a
// problem that the admin gets to see, and never a guess.

const maxLines = 2000

// Problem is something wrong in a file, in words for whoever made it.
type Problem struct {
	Line int    `json:"line"` // as a spreadsheet counts them: the headings are line 1
	Text string `json:"text"`
}

// PlayerLine is one player in a file. Nil is an empty cell: what we know stays.
type PlayerLine struct {
	Line                                        int
	Team, Short, Name                           string
	Role, Bowls, Born, Home, Bats, Style, About *string
	Shirt                                       **int
	Facts                                       []Fact // an empty value takes the fact away
}

// ScoreLine is one match of one player in a file.
type ScoreLine struct {
	Line         int
	Player, Team string
	Score
}

type File struct {
	Kind     string // players or scores
	Players  []PlayerLine
	Scores   []ScoreLine
	Extra    []string // columns that become facts
	Ignored  []string // columns that we do nothing with
	Problems []Problem
}

func (f *File) problem(line int, format string, args ...any) {
	f.Problems = append(f.Problems, Problem{line, fmt.Sprintf(format, args...)})
}

// Kinds of file.
const (
	Players = "players"
	Scores  = "scores"
)

// The headings we write, and what else people call them. Only letters and digits count.
var (
	playerColumns = [][]string{
		{"team", "teamname", "club"}, {"short", "teamshort", "shortname", "teamcode"}, {"name", "player", "playername", "fullname"},
		{"role", "playingrole", "type"}, {"bowls", "bowling"}, {"shirt", "shirtnumber", "shirtno", "jersey", "jerseynumber", "jerseyno"},
		{"born", "dob", "dateofbirth", "birthdate", "birthday"}, {"from", "home", "hometown", "birthplace", "placeofbirth", "city"},
		{"bats", "batting", "battingstyle", "battinghand"}, {"style", "bowlingstyle"}, {"about", "bio", "biography", "description"},
	}
	scoreColumns = [][]string{
		{"date", "matchdate", "playedon"}, {"player", "name", "playername"}, {"team", "teamname", "club"}, {"match", "matchname", "title", "tournament"},
		{"against", "opponent", "opposition", "versus", "vs"}, {"result", "matchresult"}, {"runs", "score"}, {"balls", "ballsfaced", "bf"},
		{"fours", "4s"}, {"sixes", "6s"}, {"out", "howout", "dismissal"}, {"overs", "oversbowled"}, {"maidens"},
		{"conceded", "runsconceded", "runsgiven"}, {"wickets", "wkts"}, {"catches"}, {"stumpings"}, {"runouts"},
	}
)

// Headings are the columns of a file, for one to fill in.
func Headings(kind string) []string {
	columns := playerColumns
	if kind == Scores {
		columns = scoreColumns
	}
	names := make([]string, len(columns))
	for i, c := range columns {
		names[i] = c[0]
	}
	return names
}

func plain(heading string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, heading)
}

// text turns the bytes of a file into text, whatever program wrote it.
func text(data []byte) (string, error) {
	switch {
	case bytes.HasPrefix(data, []byte("PK")):
		return "", refused("This is an Excel or Numbers file. Open it there and save it as CSV first.")
	case bytes.HasPrefix(data, []byte{0xFF, 0xFE}) || bytes.HasPrefix(data, []byte{0xFE, 0xFF}):
		var err error
		if data, err = utf16.UTF16(utf16.LittleEndian, utf16.ExpectBOM).NewDecoder().Bytes(data); err != nil {
			return "", refused("This file cannot be read. Save it as CSV UTF-8.")
		}
	case !utf8.Valid(data): // Excel on Windows
		data, _ = charmap.Windows1252.NewDecoder().Bytes(data)
	}
	if bytes.IndexByte(data, 0) >= 0 {
		return "", refused("This is not a CSV file.")
	}
	return strings.TrimPrefix(string(data), "\uFEFF"), nil
}

// separator is the sign between two cells. Excel uses the one of the country.
func separator(first string) rune {
	best, most := ',', 0
	for _, sign := range []rune{',', ';', '\t'} {
		if n := strings.Count(first, string(sign)); n > most {
			best, most = sign, n
		}
	}
	return best
}

type line struct {
	number int
	cells  []string
}

func lines(data []byte) ([]line, error) {
	all, err := text(data)
	if err != nil {
		return nil, err
	}
	skipped := 0
	first, rest, _ := strings.Cut(all, "\n")
	comma := separator(first)
	if sign, ok := strings.CutPrefix(strings.TrimSpace(first), "sep="); ok && len(sign) == 1 { // a note for Excel
		comma, all, skipped = rune(sign[0]), rest, 1
	}
	r := csv.NewReader(strings.NewReader(all))
	r.Comma, r.FieldsPerRecord, r.LazyQuotes = comma, -1, true
	var list []line
	for {
		cells, err := r.Read()
		if errors.Is(err, io.EOF) {
			return list, nil
		}
		if err != nil {
			return nil, refused("This file cannot be read as CSV: %v.", err)
		}
		number, _ := r.FieldPos(0)
		used := false
		for i := range cells {
			cells[i] = uncover(Tidy(cells[i], true))
			used = used || cells[i] != ""
		}
		if !used {
			continue
		}
		if list = append(list, line{number + skipped, cells}); len(list) > maxLines+1 {
			return nil, refused("This file has more than %d lines. Split it into smaller ones.", maxLines)
		}
	}
}

// Read finds out what kind of file this is and reads it. The error is for a file that makes no
// sense at all; what is wrong in single lines is in its Problems.
func Read(data []byte) (*File, error) {
	list, err := lines(data)
	if err != nil {
		return nil, err
	}
	if len(list) == 0 {
		return nil, refused("This file is empty.")
	}
	headings := list[0].cells
	find := func(columns [][]string) (at map[string]int, twice string) {
		at = map[string]int{}
		for i, heading := range headings {
			for _, names := range columns {
				if slices.Contains(names, plain(heading)) {
					if _, there := at[names[0]]; there {
						twice = heading
					}
					at[names[0]] = i
				}
			}
		}
		return at, twice
	}
	f := &File{Kind: Players, Problems: []Problem{}, Extra: []string{}, Ignored: []string{}}
	columns, needed := playerColumns, []string{"team", "name"}
	if at, _ := find(scoreColumns); has(at, "date") && has(at, "player") {
		f.Kind, columns, needed = Scores, scoreColumns, []string{"date", "player"}
	}
	at, twice := find(columns)
	for _, name := range needed {
		if !has(at, name) {
			return nil, refused("The first line has to name the columns. A file with players needs at least “team” and “name”, a file with scores “date” and “player”.")
		}
	}
	if twice != "" {
		return nil, refused("There are two columns for the same thing. One of them is “%s”.", twice)
	}
	if f.Kind == Scores && !has(at, "match") && !has(at, "against") {
		return nil, refused("A file with scores also needs a column “match” or “against”.")
	}
	if len(list) == 1 {
		return nil, refused("There is nothing below the headings yet.")
	}
	others := map[int]string{}
	for i, heading := range headings {
		known := false
		for _, column := range at {
			known = known || column == i
		}
		switch {
		case known:
		case heading == "":
		case f.Kind == Scores:
			f.Ignored = append(f.Ignored, heading)
		default:
			others[i] = heading
			f.Extra = append(f.Extra, heading)
		}
	}
	for _, l := range list[1:] {
		cell := func(name string) string {
			if i, ok := at[name]; ok && i < len(l.cells) {
				return l.cells[i]
			}
			return ""
		}
		if len(l.cells) > len(headings) && slices.ContainsFunc(l.cells[len(headings):], func(c string) bool { return c != "" }) {
			f.problem(l.number, "There are more cells than headings. Is there a comma in a text? Then put the text in quotes.")
			continue
		}
		if f.Kind == Scores {
			f.readScore(l.number, cell)
			continue
		}
		p := f.readPlayer(l.number, cell)
		for i, value := range l.cells {
			if label, ok := others[i]; ok && value != "" {
				p.Facts = append(p.Facts, Fact{label, cleared(value)})
			}
		}
		f.Players = append(f.Players, p)
	}
	return f, nil
}

// cleared is empty for a dash, which takes away what we know.
func cleared(value string) string {
	if value == "-" {
		return ""
	}
	return value
}

func has(at map[string]int, name string) bool { _, ok := at[name]; return ok }

var roles = map[string]string{
	"bat": "bat", "batter": "bat", "batsman": "bat", "batswoman": "bat", "wk": "wk", "keeper": "wk", "wicketkeeper": "wk", "wicketkeeperbatter": "wk",
	"wicketkeeperbatsman": "wk", "wkbatter": "wk", "wkbatsman": "wk", "all": "all", "allrounder": "all", "battingallrounder": "all", "bowlingallrounder": "all",
	"bowl": "bowl", "bowler": "bowl",
}

var (
	spin = regexp.MustCompile(`(?i)spin|break|orthodox|googly|chinaman|slow`)
	pace = regexp.MustCompile(`(?i)pace|fast|medium|seam|swing|quick`)
)

func bowlingOf(style string) string {
	switch {
	case spin.MatchString(style):
		return "spin"
	case pace.MatchString(style):
		return "pace"
	}
	return ""
}

func (f *File) readPlayer(number int, cell func(string) string) PlayerLine {
	p := PlayerLine{Line: number, Team: Tidy(cell("team"), false), Name: Tidy(cell("name"), false), Short: strings.ToUpper(Tidy(cell("short"), false))}
	// A dash takes away what we know. An empty cell leaves it alone.
	put := func(into **string, name string, read func(string) (string, bool)) {
		value := cell(name)
		switch value {
		case "":
			return
		case "-":
			value = ""
		default:
			ok := true
			if value, ok = read(value); !ok {
				return
			}
		}
		*into = &value
	}
	as := func(value string) (string, bool) { return value, true }
	switch {
	case p.Team == "":
		f.problem(number, "The team is missing.")
	case p.Name == "":
		f.problem(number, "The name is missing.")
	}
	put(&p.Role, "role", func(value string) (string, bool) {
		role, ok := roles[plain(value)]
		if !ok {
			f.problem(number, "The role “%s” is not one of: batter, wicket-keeper, all-rounder, bowler.", value)
		}
		return role, ok
	})
	put(&p.Style, "style", as)
	put(&p.Bowls, "bowls", func(value string) (string, bool) {
		if none := plain(value); none == "no" || none == "none" || none == "nothing" {
			return "", true
		}
		bowls := bowlingOf(value)
		if bowls == "" {
			f.problem(number, "“%s” is not a way to bowl. Write pace, spin or no.", value)
			return "", false
		}
		if p.Style == nil && len(value) > 4 { // "Right-arm fast" says more than pace
			p.Style = &value
		}
		return bowls, true
	})
	if p.Bowls == nil && p.Style != nil && *p.Style != "" {
		if bowls := bowlingOf(*p.Style); bowls != "" {
			p.Bowls = &bowls
		}
	}
	put(&p.Bats, "bats", func(value string) (string, bool) {
		switch word := plain(value); {
		case word == "r" || word == "rhb" || strings.Contains(word, "right"):
			return "right", true
		case word == "l" || word == "lhb" || strings.Contains(word, "left"):
			return "left", true
		}
		f.problem(number, "“%s” is not a hand to bat with. Write right or left.", value)
		return "", false
	})
	put(&p.Born, "born", func(value string) (string, bool) {
		at, ok := date(value)
		if !ok {
			f.problem(number, "“%s” is not a date in the past. Write it like 1998-04-23 or 23/04/1998.", value)
		}
		return at, ok
	})
	put(&p.Home, "from", as)
	put(&p.About, "about", as)
	switch value := cell("shirt"); value {
	case "":
	case "-":
		none := (*int)(nil)
		p.Shirt = &none
	default:
		n, ok := whole(strings.TrimPrefix(value, "#"), 999)
		if !ok {
			f.problem(number, "The shirt number “%s” is not a number from 0 to 999.", value)
		}
		p.Shirt = &n
	}
	return p
}

// Day before month: that is how India writes it, and Excel there.
var dates = []string{
	day, "2006/1/2", "2/1/2006", "2-1-2006", "2.1.2006", "2 Jan 2006", "2-Jan-2006", "2/Jan/2006", "2 January 2006", "Jan 2, 2006", "January 2, 2006",
	"2/1/06", "2-1-06", "2-Jan-06", "2 Jan 06",
}

func date(value string) (string, bool) {
	value, _, _ = strings.Cut(value, "T")
	if at, clock, ok := strings.Cut(value, " "); ok && strings.Contains(clock, ":") { // with the time of day
		value = at
	}
	for _, layout := range dates {
		if at, err := time.Parse(layout, value); err == nil {
			value = at.Format(day)
			return value, isDay(value)
		}
	}
	return "", false
}

// whole reads a number. Some programs write 12 as 12.0.
func whole(value string, most int) (*int, bool) {
	value = strings.TrimSpace(value)
	if whole, zeros, ok := strings.Cut(value, "."); ok && strings.Trim(zeros, "0") == "" {
		value = whole
	}
	n, err := strconv.ParseUint(value, 10, 31)
	if err != nil || int(n) > most {
		return nil, false
	}
	result := int(n)
	return &result, true
}

var over = regexp.MustCompile(`^(\d{1,3})(?:\.([0-5])0*)?$`)

func (f *File) readScore(number int, cell func(string) string) {
	before := len(f.Problems)
	get := func(name string) string {
		return cleared(Tidy(cell(name), false))
	}
	s := ScoreLine{Line: number, Player: get("player"), Team: get("team")}
	s.Title, s.Against, s.Result = get("match"), get("against"), get("result")
	if s.Title == "" && s.Against != "" {
		s.Title = "Match against " + s.Against
	}
	at, ok := date(get("date"))
	s.At = at
	switch {
	case get("date") == "":
		f.problem(number, "The date is missing.")
	case !ok:
		f.problem(number, "“%s” is not a date in the past. Write it like 2025-11-30 or 30/11/2025.", get("date"))
	}
	switch {
	case s.Player == "":
		f.problem(number, "The player is missing.")
	case s.Title == "":
		f.problem(number, "Say which match it was, or against whom.")
	case long(s.Title, 80) || long(s.Against, 40) || long(s.Result, 80):
		f.problem(number, "That is too long: 80 characters for the match and the result, 40 for the other team.")
	}
	optional := func(name string, most int) *int {
		value := get(name)
		if value == "" {
			return nil
		}
		n, ok := whole(value, most)
		if !ok {
			f.problem(number, "“%s” in the column “%s” is not a number from 0 to %d.", value, name, most)
		}
		return n
	}
	count := func(name string, most int) int {
		if n := optional(name, most); n != nil {
			return *n
		}
		return 0
	}

	// 45* is not out.
	runs, star := strings.CutSuffix(get("runs"), "*")
	batted := runs != "" && !slices.Contains([]string{"dnb", "didnotbat", "no"}, plain(runs))
	s.Fours, s.Sixes, s.Balls = count("fours", 100), count("sixes", 100), optional("balls", 1000)
	s.Out = howOut(get("out"))
	if star || !batted {
		s.Out = ""
	}
	switch {
	case batted:
		if s.Runs, ok = whole(runs, 1000); !ok {
			f.problem(number, "“%s” is not a number of runs. Write 45, or 45* for not out. Leave it empty if they did not bat.", runs)
		} else if s.Fours*4+s.Sixes*6 > *s.Runs {
			f.problem(number, "%d fours and %d sixes are more than %d runs.", s.Fours, s.Sixes, *s.Runs)
		}
	case s.Balls != nil || s.Fours > 0 || s.Sixes > 0:
		f.problem(number, "The runs are missing.")
	}

	s.Maidens, s.Conceded, s.Wickets = count("maidens", 100), count("conceded", 1000), count("wickets", 10)
	if overs := get("overs"); overs != "" {
		parts := over.FindStringSubmatch(overs)
		if parts == nil {
			f.problem(number, "“%s” is not a number of overs. Write 4, or 3.2 for three overs and two balls.", overs)
		} else {
			full, _ := strconv.Atoi(parts[1])
			balls, _ := strconv.Atoi("0" + parts[2])
			balls += full * 6
			s.Bowled = &balls
		}
	} else if s.Maidens > 0 || s.Conceded > 0 || s.Wickets > 0 {
		f.problem(number, "The overs are missing.")
	}
	if s.Bowled != nil && s.Maidens > *s.Bowled/6 {
		f.problem(number, "There cannot be more maidens than overs.")
	}
	s.Catches, s.Stumpings, s.RunOuts = count("catches", 10), count("stumpings", 10), count("runouts", 10)
	if len(f.Problems) == before {
		f.Scores = append(f.Scores, s)
	}
}

// howOut puts "c Sharma b Rao" in our own words. Empty is not out.
func howOut(value string) string {
	word := strings.ToLower(value)
	starts := func(short, long string) bool {
		return strings.HasPrefix(word, short+" ") || strings.HasPrefix(word, long) || word == short
	}
	switch plain(word) {
	case "notout", "no", "n":
		return ""
	case "", "yes", "y", "out":
		return "out"
	}
	switch {
	case strings.Contains(word, "run out") || strings.Contains(word, "runout"):
		return "run out"
	case starts("c", "caught") || starts("c&b", "c & b"):
		return "caught"
	case starts("st", "stumped"):
		return "stumped"
	case strings.Contains(word, "lbw") || strings.Contains(word, "leg before"):
		return "lbw"
	case starts("b", "bowled"):
		return "bowled"
	}
	return string([]rune(value)[:min(30, utf8.RuneCountInString(value))])
}

// A cell that starts like this is a formula for Excel. Nobody may smuggle one into the admin's
// spreadsheet, so we write such a text with a mark in front, and leave it out when it comes back.
const formula = "=+-@\t"

func cover(cell string) string {
	if cell != "" && cell != "-" && strings.ContainsAny(cell[:1], formula) {
		return "'" + cell
	}
	return cell
}

func uncover(cell string) string {
	if len(cell) > 1 && cell[0] == '\'' && strings.ContainsAny(cell[1:2], formula) {
		return cell[1:]
	}
	return cell
}

func write(rows [][]string) []byte {
	var b bytes.Buffer
	b.WriteString("\uFEFF") // or Excel would not read names such as Zoë
	w := csv.NewWriter(&b)
	w.UseCRLF = true
	for _, row := range rows {
		for i := range row {
			row[i] = cover(row[i])
		}
		w.Write(row)
	}
	w.Flush()
	return b.Bytes()
}

var roleNames = map[string]string{"bat": "batter", "wk": "wicket-keeper", "all": "all-rounder", "bowl": "bowler"}

// WritePlayers makes a file of all teams, which can be changed and uploaded again.
func WritePlayers(teams []Team) []byte {
	headings, labels := Headings(Players), []string{}
	for _, t := range teams {
		for _, p := range t.Players {
			for _, f := range p.Facts {
				if !slices.ContainsFunc(labels, func(label string) bool { return strings.EqualFold(label, f.Label) }) {
					labels = append(labels, f.Label)
				}
			}
		}
	}
	rows := [][]string{append(headings, labels...)}
	for _, t := range teams {
		for _, p := range t.Players {
			row := []string{t.Name, t.Short, p.Name, roleNames[p.Role], p.Bowls, number(p.Shirt), p.Born, p.Home, p.Bats, p.Style, p.About}
			for _, label := range labels {
				value := ""
				for _, f := range p.Facts {
					if strings.EqualFold(label, f.Label) {
						value = f.Value
					}
				}
				row = append(row, value)
			}
			rows = append(rows, row)
		}
	}
	return write(rows)
}

func number(n *int) string {
	if n == nil {
		return ""
	}
	return strconv.Itoa(*n)
}

// WriteScores makes a file of scores, which can be changed and uploaded again.
func WriteScores(list []ScoreLine) []byte {
	rows := [][]string{Headings(Scores)}
	for _, s := range list {
		runs, out, overs, bowling := number(s.Runs), s.Out, "", [3]string{}
		if s.Runs != nil && out == "" {
			runs, out = runs+"*", "not out"
		}
		if s.Bowled != nil {
			overs = strings.TrimSuffix(fmt.Sprintf("%d.%d", *s.Bowled/6, *s.Bowled%6), ".0")
			bowling = [3]string{strconv.Itoa(s.Maidens), strconv.Itoa(s.Conceded), strconv.Itoa(s.Wickets)}
		}
		rows = append(rows, []string{s.At[:len(day)], s.Player, s.Team, s.Title, s.Against, s.Result, runs, number(s.Balls), strconv.Itoa(s.Fours), strconv.Itoa(s.Sixes),
			out, overs, bowling[0], bowling[1], bowling[2], strconv.Itoa(s.Catches), strconv.Itoa(s.Stumpings), strconv.Itoa(s.RunOuts)})
	}
	return write(rows)
}
