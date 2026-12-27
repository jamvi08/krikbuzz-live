package story

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ai"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// Asker is an AI that answers in JSON: ai.Client in real life.
type Asker interface {
	Ask(ctx context.Context, req ai.Request, into any) error
}

// LineModels are the quickest ones that write well.
var LineModels = []ai.Model{
	{Provider: ai.Gemini, ID: "gemini-3.1-flash-lite", Effort: "minimal", Strict: true},
	{Provider: ai.Gemini, ID: "gemini-3.5-flash-lite", Effort: "minimal", Strict: true},
}

const (
	// linePatience keeps a line from arriving long after its ball. Until then the page has
	// its own plain words.
	linePatience = 4500 * time.Millisecond
	LinePerTry   = 2500 * time.Millisecond // leaves time to ask a second model
)

// moment is a ball worth a line of its own, with what else is true about it.
type moment struct {
	what   Delivery
	blanks Blanks
	mean   map[string]string // what each blank stands for
	notes  []string
	truths Truths
}

// bigMoment returns nil for an ordinary ball. after is the scoreboard with this ball on it.
func bigMoment(m *cricket.Match, b *cricket.Ball, after *cricket.State) *moment {
	inn := after.Current()
	batter := lineOf(inn, b.Batter)
	reached := 0
	for _, mark := range []int{50, 100, 150} {
		if batter.Runs >= mark && batter.Runs-b.RunsBat < mark {
			reached = mark
		}
	}
	if b.Wicket == nil && b.RunsBat < 4 && reached == 0 && !inn.Done || Describe(b).Result == "" {
		return nil
	}

	x := &moment{what: Describe(b), blanks: Names(b), mean: map[string]string{}, truths: Truths{Words: map[string]bool{}}}
	for name, meaning := range map[string]string{
		"batter": "the batter", "bowler": "the bowler", "fielder": "who made the catch, stumping or throw", "out": "who is out",
	} {
		if x.blanks[name] != "" {
			x.mean[name] = meaning
		}
	}
	add := func(name, value, meaning string) { x.blanks[name], x.mean[name] = value, meaning }
	who, player := batter, "{batter}"
	if b.Wicket != nil && b.Wicket.Kind == cricket.RunOut {
		who, player = lineOf(inn, b.Wicket.Player), "{out}"
	}
	add("runs", fmt.Sprint(who.Runs), "the runs "+player+" has in this innings, just the number")
	add("balls", cricket.Plural(who.Balls, "ball"), "the balls "+player+" has faced, with the word balls")
	add("score", fmt.Sprintf("%d/%d", inn.Runs, inn.Wickets), "the score of the batting team")

	switch {
	case reached > 0:
		x.truths.Numbers = append(x.truths.Numbers, reached)
		x.notes = append(x.notes, fmt.Sprintf("This brings up {batter}'s %s. That is the story.", map[int]string{50: "fifty", 100: "hundred", 150: "hundred and fifty"}[reached]))
		if reached == 150 {
			x.truths.Numbers = append(x.truths.Numbers, 50, 100)
		}
	case b.Wicket != nil:
		x.notes = append(x.notes, player+" goes for {runs} from {balls}.")
	}
	if b.Wicket != nil && b.Wicket.Kind != cricket.RunOut {
		for _, bowler := range inn.Bowlers {
			if bowler.Name == b.Bowler && bowler.Wickets >= 3 {
				add("bowler_wickets", cricket.Plural(bowler.Wickets, "wicket"), "the wickets {bowler} has now, with the word wickets")
			}
		}
	}
	switch {
	case after.Result != "":
		add("result", string(after.Result), "how the match ended, a sentence without its full stop")
		x.notes = append(x.notes, "The match is over: {result}. That is the story.")
		for word := range set("win wins won winning victory chase tie tied") {
			x.truths.Words[word] = true
		}
	case inn.Done:
		x.notes = append(x.notes, "That is the end of the innings, at {score}.")
	case inn.Target != nil:
		// One blank for the whole thing: apart, the two numbers could be used for anything.
		add("equation", fmt.Sprintf("%s needed from %s", cricket.Plural(*inn.Target-inn.Runs, "run"), cricket.Plural(m.Overs*6-inn.Balls, "ball")),
			"what the chase has come down to, such as: so many runs needed from so many balls")
		x.notes = append(x.notes, "The chase now: {equation}.")
		x.truths.Words["win"], x.truths.Words["chase"] = true, true
	}
	return x
}

func lineOf(inn *cricket.Innings, name string) cricket.BatterLine {
	for _, b := range inn.Batters {
		if b.Name == name {
			return b
		}
	}
	return cricket.BatterLine{Name: name}
}

const momentRules = `
# This time
You get one delivery, live, and write one line for it. "blanks" says what each blank stands for: the app puts the real name or number in. "notes" says what else is true. You may use one note if it makes the line better, and must if it is the story. Up to 22 words.
Name the player with {batter} or {out}, rather than saying "the batter" or "the batting team".
You do not know any score or count, so never guess one, not even in words. If the line needs one, it has to be a blank:
- Good: "{batter} has to go, for {runs} from {balls}."
- Wrong, because the numbers are made up: "{batter} goes for twenty from ten balls."`

var lineSchema = json.RawMessage(`{"type":"object","properties":{"line":{"type":"string"}},"required":["line"],"additionalProperties":false}`)

// fresh asks the AI for a line about this very moment.
func (t *Teller) fresh(ctx context.Context, x *moment) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, linePatience)
	defer cancel()
	mean := map[string]string{}
	for name, meaning := range x.mean {
		mean["{"+name+"}"] = meaning
	}
	data, err := json.Marshal(map[string]any{"delivery": x.what, "blanks": mean, "must": Must(x.what), "notes": x.notes})
	if err != nil {
		return "", err
	}
	var answer struct{ Line string }
	if err := t.Lines.Ask(ctx, ai.Request{
		Rules: LineRules + momentRules, Data: string(data), Schema: lineSchema, MaxTokens: 300, Temperature: 1,
	}, &answer); err != nil {
		return "", err
	}
	line := tidy(answer.Line)
	if err := Check(line, x.what, t.known, x.truths); err != nil {
		return "", fmt.Errorf("%q: %w", line, err)
	}
	return x.blanks.fill(line)
}
