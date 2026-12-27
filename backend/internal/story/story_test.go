package story

import (
	"fmt"
	"math/rand/v2"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

func prepared(t *testing.T) *Teller {
	t.Helper()
	teller := &Teller{MatchID: "demo", Match: cricket.DemoMatch}
	if err := teller.Prepare(); err != nil {
		t.Fatal(err)
	}
	return teller
}

// bowl plays random matches and shows every ball with the scoreboard after it.
func bowl(t *testing.T, seed uint64, balls int, see func(b *cricket.Ball, after *cricket.State)) {
	t.Helper()
	match := cricket.DemoMatch()
	state := cricket.NewLoop(match, 1, 0)
	rng := rand.New(rand.NewPCG(seed, 0)).Float64
	for range balls {
		b, after, err := cricket.Simulate(match, state, rng, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		state = after
		see(&b, after)
	}
}

// Every ball has to get a line even when no AI answers, and the line has to be true.
func TestCollectionHasALineForEveryBall(t *testing.T) {
	teller := prepared(t)
	kinds := map[string]bool{}
	bowl(t, 5, 100_000, func(b *cricket.Ball, _ *cricket.State) {
		text := teller.ready(b)
		if text == "" || strings.ContainsAny(text, "{}") {
			t.Fatalf("ball %+v got %q", b, text)
		}
		if b.Wicket != nil && !strings.Contains(text, surname(b.Wicket.Player)) {
			t.Fatalf("%s is out, but the line is %q", b.Wicket.Player, text)
		}
		kinds[Describe(b).String()] = true
	})
	seen := map[string]bool{}
	bowl(t, 6, 100_000, func(b *cricket.Ball, _ *cricket.State) {
		d := Describe(b)
		if seen[d.String()] {
			return
		}
		seen[d.String()] = true
		for _, line := range teller.collection[d.String()] {
			if err := Check(line, d, teller.known, Truths{}); err != nil {
				t.Errorf("%s: %q: %v", d, line, err)
			}
			if _, err := Names(b).fill(line); err != nil {
				t.Errorf("%s: %q: %v", d, line, err)
			}
		}
		if len(teller.collection[d.String()]) < 4 {
			t.Errorf("only %d lines for %s", len(teller.collection[d.String()]), d)
		}
	})
	for kind := range teller.collection {
		if !kinds[kind] && !seen[kind] {
			t.Errorf("there are lines for %q, which never happens", kind)
		}
	}
}

func TestCheckThrowsOutWhatIsNotTrue(t *testing.T) {
	teller := prepared(t)
	four := Delivery{Result: "four", Shot: "pull", To: "square leg"}
	caught := Delivery{Result: "caught", Shot: "lofted drive", To: "long-on"}
	single := Delivery{Result: "single", Shot: "tuck", To: "mid-wicket"}
	dot := Delivery{Result: "no run", Shot: "defended", Length: "good length"}
	for _, c := range []struct {
		line string
		what Delivery
		also Truths
		ok   bool
	}{
		{"Pulled away hard to square leg for four!", four, Truths{}, true},
		{"{batter} pulls {bowler} for four.", four, Truths{}, true},
		{"{batter} pulls it for four to bring up the fifty!", four, Truths{Numbers: []int{50}}, true},
		{"Tucked to mid-wicket for a single, one of the calmer moments.", single, Truths{}, true},
		{"Caught! {fielder} holds on at long-on and {batter} is gone.", caught, Truths{}, true},

		{"{batter} moves to 46 with that four.", four, Truths{}, false},                                    // a number
		{"{batter} moves to forty-six with that four.", four, Truths{}, false},                             // in words
		{"{batter} pulls it for four to bring up the fifty!", four, Truths{}, false},                       // not so
		{"That is six over square leg, not four.", four, Truths{}, false},                                  // another number
		{"Kohli pulls it away for four.", four, Truths{}, false},                                           // a name we never gave
		{"Pulled for four, just as Rohit likes it.", four, Truths{}, false},                                //
		{"He pulls it away for four.", four, Truths{}, false},                                              // guesses who it is
		{"Pulled for four and the crowd goes wild.", four, Truths{}, false},                                // made up
		{"A short ball, pulled away for four.", four, Truths{}, false},                                     // we never said short
		{"Pulled away hard to square leg.", four, Truths{}, false},                                         // what came of it?
		{"Pulled for four, and that wins the match.", four, Truths{}, false},                               //
		{"Caught! {fielder} holds on at long-on.", caught, Truths{}, false},                                // who is out?
		{"Caught! {fielder} takes it and {batter} goes for ten.", caught, Truths{}, false},                 //
		{"Tucked to mid-wicket for a single, and a wicket falls.", single, Truths{}, false},                // it did not
		{"Tucked to mid-wicket for two.", single, Truths{}, false},                                         //
		{"Defended on a good length, and the free hit is wasted.", dot, Truths{}, false},                   //
		{"Tucked to mid-wicket for a single — lovely.", single, Truths{}, false},                           // our style
		{"Tucked to mid-wicket for a single. " + strings.Repeat("So calm. ", 20), single, Truths{}, false}, // too long
		{"{batter} finds the rope again, pulled for four.", four, Truths{}, false},                         // was there one before?
		{"Defended on a good length, straight into the hands of the bowler.", dot, Truths{}, false},        // that would be out
		{"{batter} is off the mark, tucked to mid-wicket for a single.", single, Truths{}, false},
		{"", single, Truths{}, false},
	} {
		if err := Check(c.line, c.what, teller.known, c.also); (err == nil) != c.ok {
			t.Errorf("%q: %v", c.line, err)
		}
	}
	if _, err := (Blanks{"batter": "Naik"}).fill("{batter} and {captain}"); err == nil {
		t.Error("a blank that does not exist was accepted")
	}
	if _, err := (Blanks{"batter": "Naik"}).fill("{batter} and {batter"); err == nil {
		t.Error("a broken blank was accepted")
	}
}

// The blanks of a big moment, compared with a separate count of the balls.
func TestBigMomentsHaveTheRightNumbers(t *testing.T) {
	type tally struct{ runs, balls int }
	scores := map[string]*tally{}
	total, wickets, loop, innings, found, milestones := 0, 0, 0, 0, 0, 0
	bowl(t, 7, 20_000, func(b *cricket.Ball, after *cricket.State) {
		if b.Loop != loop || b.Innings != innings {
			loop, innings, total, wickets, scores = b.Loop, b.Innings, 0, 0, map[string]*tally{}
		}
		if scores[b.Batter] == nil {
			scores[b.Batter] = &tally{}
		}
		s := scores[b.Batter]
		before := s.runs
		s.runs += b.RunsBat
		if b.Extra != cricket.Wide {
			s.balls++
		}
		total += b.Runs
		if b.Wicket != nil {
			wickets++
		}
		x := bigMoment(cricket.DemoMatch(), b, after)
		if (b.Wicket != nil || b.RunsBat >= 4) && x == nil {
			t.Fatalf("not a big moment: %+v", b)
		}
		if x == nil {
			return
		}
		found++
		who := s
		if b.Wicket != nil && scores[b.Wicket.Player] != nil {
			who = scores[b.Wicket.Player]
		} else if b.Wicket != nil {
			who = &tally{}
		}
		if got, want := x.blanks["runs"], fmt.Sprint(who.runs); got != want {
			t.Fatalf("%+v: runs %s, want %s", b, got, want)
		}
		if got, want := x.blanks["balls"], cricket.Plural(who.balls, "ball"); got != want {
			t.Fatalf("%+v: balls %s, want %s", b, got, want)
		}
		if got, want := x.blanks["score"], fmt.Sprintf("%d/%d", total, wickets); got != want {
			t.Fatalf("score %s, want %s", got, want)
		}
		if crossed := before < 50 && s.runs >= 50 || before < 100 && s.runs >= 100; crossed != (len(x.truths.Numbers) > 0 && x.truths.Numbers[0] < 150) {
			t.Fatalf("%d to %d runs, but the milestones are %v", before, s.runs, x.truths.Numbers)
		} else if crossed {
			milestones++
		}
		for name := range x.blanks {
			if x.mean[name] == "" {
				t.Fatalf("nobody told the AI what {%s} means", name)
			}
		}
	})
	if found < 1000 || milestones < 20 {
		t.Errorf("only %d moments and %d milestones, so this test proves little", found, milestones)
	}
}

func TestPlainSummaryOfManyInnings(t *testing.T) {
	odd := regexp.MustCompile(`(^|[^.\d])1 (runs|balls|wickets|fours|sixes)\b|[{}]|  |\.\.|%!`)
	innings := 0
	teller := prepared(t)
	bowl(t, 8, 60_000, func(b *cricket.Ball, after *cricket.State) {
		if !after.Current().Done {
			return
		}
		innings++
		sum := teller.summarize(t.Context(), after)
		if sum.By != "code" || len(sum.Highlights) != 3 || sum.Seq != b.Seq || sum.Innings != b.Innings {
			t.Fatalf("%+v", sum)
		}
		for _, text := range append(sum.Highlights, sum.Text, sum.Score) {
			if odd.MatchString(text) {
				t.Fatalf("odd text: %q", text)
			}
		}
		if after.Result != "" && !strings.Contains(sum.Text, string(after.Result)) {
			t.Fatalf("the match is over, but the summary is %q", sum.Text)
		}
	})
	if innings < 300 {
		t.Errorf("only %d innings", innings)
	}
}

func TestSummaryChecks(t *testing.T) {
	teller := prepared(t)
	blanks := Blanks{"team": "Konkan Kraits", "total": "180/5", "top_scorer": "Rohan Naik", "top_score": "72 from 41 balls",
		"best_bowler": "Kiran Palnati", "best_figures": "3 wickets for 24", "sixes": "9 sixes", "best_over": "over 16", "result": "Konkan Kraits won by 5 wickets"}
	good := []string{"{team} batted well and reached {total}.", "{top_scorer} led the way with {top_score}.", "{best_bowler} took {best_figures}.", "There were {sixes} in the innings."}
	if filled, err := teller.checkSummary([]string{good[0], good[1], good[2], "{best_over} was the best one for {team}."}, 1, blanks, nil); err != nil || filled[3] != "Over 16 was the best one for Konkan Kraits." {
		t.Error(filled, err)
	}
	change := func(i int, text string) []string {
		list := append([]string{}, good...)
		list[i] = text
		return list
	}
	if filled, err := teller.checkSummary(good, 1, blanks, nil); err != nil || filled[1] != "Rohan Naik led the way with 72 from 41 balls." {
		t.Fatal(filled, err)
	}
	for name, texts := range map[string][]string{
		"two highlights":            good[:3],
		"a number":                  change(3, "There were 9 sixes, or so {team} say."),
		"a number in words":         change(3, "There were nine sixes from {team}."),
		"a name":                    change(1, "Naik led the way for {team}."),
		"someone else's runs":       change(1, "{best_bowler} led the way with {top_score}."),
		"a highlight without facts": change(3, "It was a lively innings to watch."),
		"a chase too early":         change(1, "{top_scorer} led the chase with {top_score}."),
		"momentum":                  change(3, "The {sixes} turned the momentum of the innings."),
		"an adjective with an over": change(3, "An explosive {best_over} brought {sixes}."),
		"an article with a number":  change(3, "There was a {sixes} storm in the innings."),
		"a clumsy partnership":      change(3, "The {sixes} haul was the story of the innings."),
		"the unit twice":            change(3, "There were {sixes} sixes in the innings."),
		"the same twice":            change(3, "{best_bowler} took {best_figures}."),
		"no total":                  change(0, "{team} batted well."),
		"a winner at half time":     change(0, "{team} won it with {total}."),
		"an unknown blank":          change(3, "There were {catches} in the innings."),
	} {
		if filled, err := teller.checkSummary(texts, 1, blanks, nil); err == nil {
			t.Errorf("%s was accepted: %q", name, filled)
		}
	}
	if _, err := teller.checkSummary(good, 2, blanks, nil); err == nil {
		t.Error("a summary of the whole match does not say who won")
	}
}
