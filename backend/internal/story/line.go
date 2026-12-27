package story

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// Delivery is what the AI is told about a ball: what happened, and no names. Balls of the
// same kind have the same Delivery, so a line written for one fits them all.
type Delivery struct {
	Result string `json:"result"`
	Shot   string `json:"shot,omitempty"`
	To     string `json:"to,omitempty"`
	Length string `json:"length,omitempty"`
}

func (d Delivery) String() string {
	return strings.Join(slices.DeleteFunc([]string{d.Result, d.Shot, d.To, d.Length}, func(s string) bool { return s == "" }), ", ")
}

// Describe says what kind of ball this was.
func Describe(b *cricket.Ball) Delivery {
	shot, to := string(b.Shot), string(b.Zone)
	switch {
	case b.Wicket != nil && b.Wicket.Kind == cricket.Caught:
		return Delivery{Result: "caught", Shot: shot, To: to}
	case b.Wicket != nil && b.Wicket.Kind == cricket.RunOut && b.RunsBat > 0:
		return Delivery{Result: "run out going for another run"}
	case b.Wicket != nil && b.Wicket.Kind == cricket.RunOut:
		return Delivery{Result: "run out"}
	case b.Wicket != nil:
		return Delivery{Result: b.Wicket.Kind, Length: b.Length}
	case b.Extra == cricket.NoBall && slices.Contains([]int{0, 1, 4, 6}, b.RunsBat):
		return Delivery{Result: "no-ball" + map[int]string{1: " and a single", 4: " hit for four", 6: " hit for six"}[b.RunsBat]}
	case b.Extra == cricket.Wide && b.Extras > 1:
		return Delivery{Result: "wide with extra runs"}
	case b.Extra == cricket.Wide:
		return Delivery{Result: "wide"}
	case (b.Extra == cricket.Bye || b.Extra == cricket.LegBye) && (b.Extras == 1 || b.Extras == 4):
		name := map[cricket.Maybe]string{cricket.Bye: "bye", cricket.LegBye: "leg-bye"}[b.Extra]
		if b.Extras > 1 {
			name = "four " + name + "s"
		}
		return Delivery{Result: name}
	case b.Extra != "" || b.RunsBat == 5:
		return Delivery{} // the simulator never bowls these, so there are no lines about them
	case b.RunsBat == 0 && to == "":
		return Delivery{Result: "no run", Shot: shot, Length: b.Length}
	}
	return Delivery{Result: []string{"no run", "single", "two runs", "three runs", "four", "", "six"}[b.RunsBat], Shot: shot, To: to}
}

// claims are words that say what happened. A line may use one only if it did.
var claims = set(`wicket wickets caught catch catches catching dismissed dismissal dismisses stumped stumping lbw departs departed
	breakthrough gone bowled castled run-out leg-before
	boundary boundaries rope ropes fence maximum
	dot free no-ball wide bye byes leg-bye leg-byes
	short full fuller shorter yorker half-volley bouncer length overpitched
	pad pads hip hips foot side outside edge edges edged
	win wins won winning winner victory lose loses lost losing defeat tie tied target chase
	spin spinner spinning googly swing swinging inswinger outswinger seam seaming seamer cutter doosra pacer pace slower express
	another again consecutive successive back-to-back finally already yet continues continued continuing repeat same first second third
	hands mark drops pitched appeal appeals appealed appealing shout`)

const (
	fell   = "wicket caught catch catches dismissed dismissal dismisses departs departed breakthrough gone "
	fenced = "boundary boundaries rope ropes fence "
)

type outcome struct {
	says   []string // a line must have one of these, so that it is clear what happened
	claims map[string]bool
	number []int    // may be written as a word
	names  []string // blanks a line has to use
}

var outcomes = map[string]outcome{
	"no run":                        {nil, set("dot"), nil, nil},
	"single":                        {[]string{"single", "one"}, nil, []int{1}, nil},
	"two runs":                      {[]string{"two", "couple"}, nil, []int{2}, nil},
	"three runs":                    {[]string{"three"}, nil, []int{3}, nil},
	"four":                          {[]string{"four", "boundary"}, set(fenced), []int{4}, nil},
	"six":                           {[]string{"six", "maximum"}, set(fenced + "maximum"), []int{6}, nil},
	"caught":                        {[]string{"caught", "catch", "pouche"}, set(fell + "hands"), nil, []string{"batter", "fielder"}},
	"bowled":                        {[]string{"bowled", "stumps", "castled"}, set(fell + "bowled castled"), nil, []string{"batter"}},
	"lbw":                           {[]string{"lbw", "leg before"}, set(fell + "lbw leg-before pad pads appeal appeals shout"), nil, []string{"batter"}},
	"stumped":                       {[]string{"stumped", "stumping"}, set(fell + "stumped stumping"), nil, []string{"batter", "fielder"}},
	"run out":                       {[]string{"run out"}, set(fell + "run-out"), nil, []string{"out", "fielder"}},
	"run out going for another run": {[]string{"run out"}, set(fell + "run-out"), nil, []string{"out", "fielder"}},
	"wide":                          {[]string{"wide"}, set("wide"), nil, nil},
	"wide with extra runs":          {[]string{"wide"}, set("wide"), nil, nil},
	"no-ball":                       {[]string{"no-ball"}, set("no-ball free"), nil, nil},
	"no-ball and a single":          {[]string{"no-ball"}, set("no-ball free"), []int{1}, nil},
	"no-ball hit for four":          {[]string{"no-ball"}, set("no-ball free " + fenced), []int{4}, nil},
	"no-ball hit for six":           {[]string{"no-ball"}, set("no-ball free maximum " + fenced), []int{6}, nil},
	"bye":                           {[]string{"bye"}, set("bye byes"), []int{1}, nil},
	"four byes":                     {[]string{"bye"}, set("bye byes " + fenced), []int{4}, nil},
	"leg-bye":                       {[]string{"leg-bye"}, set("leg-bye leg-byes pad pads"), []int{1}, nil},
	"four leg-byes":                 {[]string{"leg-bye"}, set("leg-bye leg-byes pad pads " + fenced), []int{4}, nil},
}

const longestLine = 140

// Truths are what may be said besides the ball itself, such as "fifty" when it brings one up.
type Truths struct {
	Numbers []int
	Words   map[string]bool
}

// Check says what is wrong with a line for this kind of ball, if anything.
func Check(line string, d Delivery, known map[string]bool, also Truths) error {
	o, ok := outcomes[d.Result]
	if !ok {
		return fmt.Errorf("unknown result %q", d.Result)
	}
	if err := honest(line, longestLine, append(also.Numbers, o.number...), known); err != nil {
		return err
	}
	lower := strings.ToLower(line)
	if len(o.says) > 0 && !slices.ContainsFunc(o.says, func(word string) bool { return strings.Contains(lower, word) }) {
		return fmt.Errorf("does not say %q", o.says[0])
	}
	for _, name := range o.names {
		if !uses(line, name) {
			return fmt.Errorf("does not name the %s", name)
		}
	}
	told := set(d.Result + " " + d.Shot + " " + d.To + " " + strings.ReplaceAll(d.Length, "-", " ") + " " + d.Length)
	if strings.HasPrefix(d.Shot, "beaten") {
		told["edge"] = true // the one it went past
	}
	for _, word := range wordsOf(lower) {
		if claims[word] && !o.claims[word] && !told[word] && !also.Words[word] {
			return fmt.Errorf("%q did not happen", word)
		}
	}
	if !strings.ContainsAny(line[len(line)-1:], ".!") {
		return errors.New("is not a sentence")
	}
	return nil
}

// Names are the blanks a line of the collection can use.
func Names(b *cricket.Ball) Blanks {
	names := Blanks{"bowler": surname(b.Bowler)}
	if b.Wicket != nil && b.Wicket.Kind == cricket.RunOut {
		names["out"] = surname(b.Wicket.Player)
	} else {
		names["batter"] = surname(b.Batter)
	}
	if b.Wicket != nil && b.Wicket.Fielder != "" {
		names["fielder"] = surname(string(b.Wicket.Fielder))
	}
	return names
}

func surname(name string) string { return name[strings.LastIndex(name, " ")+1:] }

// Collection has lines for every kind of ball the simulator can bowl. An AI wrote them,
// with the same rules as the live ones, and "npm run write:lines" asks it for more.
type Collection map[string][]string

//go:embed lines.json
var written []byte

func LoadCollection() (Collection, error) {
	var c Collection
	return c, json.Unmarshal(written, &c)
}

// Words returns every word the collection uses, and those for shots and places.
func (c Collection) Words() map[string]bool {
	known := map[string]bool{}
	for kind, lines := range c {
		for _, text := range append(lines, kind) {
			for _, word := range wordsOf(text) {
				known[strings.ToLower(strings.Trim(word, "-'’"))] = true
			}
		}
	}
	return known
}

// Must returns the blanks that a line for this kind of ball has to use.
func Must(d Delivery) []string {
	var must []string
	for _, name := range outcomes[d.Result].names {
		must = append(must, "{"+name+"}")
	}
	return must
}

// LineRules is what the AI is told about writing commentary.
//
//go:embed line.txt
var LineRules string
