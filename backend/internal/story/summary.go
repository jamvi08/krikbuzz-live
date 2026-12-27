package story

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ai"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// SummaryModels may take a little longer than a line: the next innings has only begun.
var SummaryModels = []ai.Model{
	{Provider: ai.Gemini, ID: "gemini-3.5-flash-lite", Effort: "low", Strict: true},
	{Provider: ai.Gemini, ID: "gemini-3.1-flash-lite", Effort: "low", Strict: true},
	{Provider: ai.Groq, ID: "openai/gpt-oss-120b", Effort: "low", Strict: true},
}

const (
	summaryPatience = 20 * time.Second
	SummaryPerTry   = 8 * time.Second
)

//go:embed summary.txt
var summaryRules string

var summarySchema = json.RawMessage(`{"type":"object","properties":{"summary":{"type":"string"},
	"highlights":{"type":"array","items":{"type":"string"}}},"required":["summary","highlights"],"additionalProperties":false}`)

// Summary is what fans are sent when an innings ends.
type Summary struct {
	Type       string   `json:"type"` // always "summary"
	MatchID    string   `json:"matchId"`
	Seq        int      `json:"seq"` // the last ball of the innings
	Loop       int      `json:"loop"`
	Innings    int      `json:"innings"`
	Team       string   `json:"team"`
	Score      string   `json:"score"`
	Text       string   `json:"text"`
	Highlights []string `json:"highlights"` // always three
	By         string   `json:"by"`         // who wrote it: "ai" or "code"
}

type fact struct {
	name, meaning, value string
}

// factsOf works out what there is to tell about a finished innings.
func factsOf(m *cricket.Match, s *cricket.State) (facts []fact, numbers []int) {
	inn := s.Current()
	add := func(name, meaning, value string) { facts = append(facts, fact{name, meaning, value}) }
	add("team", "the batting team", m.Team(inn.Batting).Name)
	add("opponent", "the bowling team", m.Team(inn.Bowling).Name)
	add("total", "the total, runs and wickets", fmt.Sprintf("%d/%d", inn.Runs, inn.Wickets))
	overs := cricket.OversText(inn.Balls) + " overs"
	if inn.Balls%6 == 0 {
		overs = cricket.Plural(inn.Balls/6, "over")
	}
	add("overs", "how long the innings lasted", overs)

	batters := slices.Clone(inn.Batters)
	slices.SortStableFunc(batters, func(a, b cricket.BatterLine) int { return b.Runs - a.Runs })
	fours, sixes := 0, 0
	for i, b := range batters {
		fours, sixes = fours+b.Fours, sixes+b.Sixes
		if i < 2 && b.Runs > 0 {
			rank := []string{"top", "second"}[i]
			add(rank+"_scorer", "the batter with the "+map[string]string{"top": "most", "second": "second most"}[rank]+" runs", b.Name)
			add(rank+"_score", "what {"+rank+"_scorer} made", fmt.Sprintf("%d from %s", b.Runs, cricket.Plural(b.Balls, "ball")))
		}
	}
	for _, mark := range []int{50, 100} {
		if batters[0].Runs >= mark {
			numbers = []int{mark}
		}
	}
	bowlers := slices.Clone(inn.Bowlers)
	slices.SortStableFunc(bowlers, func(a, b cricket.BowlerLine) int {
		if a.Wickets != b.Wickets {
			return b.Wickets - a.Wickets
		}
		return a.Runs - b.Runs
	})
	if best := bowlers[0]; best.Wickets > 0 {
		add("best_bowler", "the bowler with the most wickets", best.Name)
		add("best_figures", "what {best_bowler} took", fmt.Sprintf("%s for %d", cricket.Plural(best.Wickets, "wicket"), best.Runs))
	}

	best, start, finish := 0, 0, 0
	for i, runs := range inn.OverRuns {
		if runs > inn.OverRuns[best] {
			best = i
		}
		if i < 6 {
			start += runs
		}
		if i >= m.Overs-5 {
			finish += runs
		}
	}
	add("best_over", "the over that brought the most runs", fmt.Sprintf("over %d", best+1))
	add("best_over_runs", "the runs in {best_over}", cricket.Plural(inn.OverRuns[best], "run"))
	if len(inn.OverRuns) >= 6 {
		add("start", "the runs in the powerplay, the opening overs", cricket.Plural(start, "run"))
	}
	if len(inn.OverRuns) == m.Overs {
		add("finish", "the runs in the closing overs", cricket.Plural(finish, "run"))
	}
	stand, from := inn.Partnership.Runs, 0
	for _, fall := range inn.FallOf {
		stand, from = max(stand, fall.Runs-from), fall.Runs
	}
	add("stand", "the biggest partnership", cricket.Plural(stand, "run"))
	add("fours", "the fours hit in the innings", cricket.Plural(fours, "four"))
	add("sixes", "the sixes hit in the innings", cricket.PluralOf(sixes, "six", "sixes"))
	if inn.Number == 1 {
		add("target", "what {opponent} need to win", cricket.Plural(inn.Runs+1, "run"))
	} else {
		add("target", "what {team} were chasing", cricket.Plural(*inn.Target, "run"))
		add("result", "how the match ended, a whole sentence without its full stop", string(s.Result))
	}
	return facts, numbers
}

// owners say whose number a blank is. Used apart, it would seem to be someone else's.
var owners = map[string]string{
	"top_score": "top_scorer", "second_score": "second_scorer", "best_figures": "best_bowler", "best_over_runs": "best_over",
}

func (t *Teller) summarize(ctx context.Context, s *cricket.State) Summary {
	inn := s.Current()
	facts, numbers := factsOf(t.Match(), s)
	blanks := Blanks{}
	for _, f := range facts {
		blanks[f.name] = f.value
	}
	sum := Summary{
		Type: "summary", MatchID: t.MatchID, Seq: s.Seq, Loop: s.Loop, Innings: inn.Number,
		Team: blanks["team"], Score: blanks["total"] + " in " + blanks["overs"],
	}
	if t.Summaries != nil {
		text, highlights, err := t.askSummary(ctx, inn.Number, facts, blanks, numbers)
		if err == nil {
			sum.Text, sum.Highlights, sum.By = text, highlights, "ai"
			return sum
		}
		if ctx.Err() == nil {
			t.log("summary by code", err)
		}
	}
	sum.Text, sum.Highlights, sum.By = plainSummary(blanks)
	return sum
}

func (t *Teller) askSummary(ctx context.Context, innings int, facts []fact, blanks Blanks, numbers []int) (string, []string, error) {
	ctx, cancel := context.WithTimeout(ctx, summaryPatience)
	defer cancel()
	type given struct {
		Blank   string `json:"blank"`
		Meaning string `json:"meaning"`
		Value   string `json:"value"`
	}
	list := make([]given, len(facts))
	for i, f := range facts {
		list[i] = given{"{" + f.name + "}", f.meaning, f.value}
	}
	// A text that breaks a rule gets one more chance, knowing what was wrong.
	var problem error
	for range 2 {
		given := map[string]any{"innings": innings, "facts": list}
		if problem != nil {
			given["your last answer was refused because"] = problem.Error()
		}
		data, err := json.Marshal(given)
		if err != nil {
			return "", nil, err
		}
		var answer struct {
			Summary    string
			Highlights []string
		}
		if err := t.Summaries.Ask(ctx, ai.Request{
			Rules: summaryRules, Data: string(data), Schema: summarySchema, MaxTokens: 1500, Temperature: 1,
		}, &answer); err != nil {
			return "", nil, errors.Join(problem, err)
		}
		texts := append([]string{answer.Summary}, answer.Highlights...)
		if texts, problem = t.checkSummary(texts, innings, blanks, numbers); problem == nil {
			return texts[0], texts[1:], nil
		}
	}
	return "", nil, problem
}

// checkSummary takes the summary and its highlights, and returns them with the blanks filled.
func (t *Teller) checkSummary(texts []string, innings int, blanks Blanks, numbers []int) ([]string, error) {
	if len(texts) != 4 {
		return nil, fmt.Errorf("%d highlights", len(texts)-1)
	}
	if must := map[int]string{1: "total", 2: "result"}[innings]; !uses(texts[0], must) {
		return nil, fmt.Errorf("the summary does not have {%s}", must)
	}
	filled := make([]string, len(texts))
	for i, text := range texts {
		text = tidy(text)
		longest := 160
		if i == 0 {
			longest = 320
		}
		if err := honest(text, longest, numbers, t.known); err != nil {
			return nil, fmt.Errorf("%q: %w", text, err)
		}
		for _, word := range wordsOf(strings.ToLower(text)) {
			if notSo[innings][word] {
				return nil, fmt.Errorf("%q: %q is not in the facts", text, word)
			}
		}
		if clumsy.MatchString(fitting.ReplaceAllString(text, "")) {
			return nil, fmt.Errorf("%q does not read well with its values", text)
		}
		if i > 0 && !strings.Contains(text, "{") {
			return nil, fmt.Errorf("%q has no fact", text)
		}
		if i > 0 && slices.Contains(texts[1:i], texts[i]) {
			return nil, fmt.Errorf("%q comes twice", text)
		}
		for _, sentence := range strings.SplitAfter(text, ". ") {
			for name, owner := range owners {
				if uses(sentence, name) && !uses(sentence, owner) {
					return nil, fmt.Errorf("%q does not say whose {%s} it is", text, name)
				}
			}
		}
		done, err := blanks.fill(text)
		if err != nil {
			return nil, fmt.Errorf("%q: %w", text, err)
		}
		filled[i] = strings.ToUpper(done[:1]) + done[1:] // "over 16" can be the first word
	}
	return filled, nil
}

// notSo are words that the facts of each innings never bear out. Only the second one is a
// chase, and only at its end has anybody won.
var notSo = map[int]map[string]bool{
	1: set(`won wins winner winners victory victorious lost loses defeat defeated tied chase chased chases chasing reply replied
		` + feelings),
	2: set("set sets setting " + feelings),
}

const feelings = " momentum turning turned swung pressure nerves nervous comeback deserved destiny "

// clumsy finds blanks where their values do not fit: "explosive over 16", "the 84 runs partnership".
var clumsy = regexp.MustCompile(`(?i)` +
	`[a-z]\w* \{best_over\}` + // the ones that do fit are taken out first
	`|\{(stand|start|finish|best_over_runs|best_figures|fours|sixes|overs)\} (partnership|stand|start|finish|over|total|haul|spell|powerplay|innings)` +
	`|\b(a|an|the) \w+ \{(stand|start|finish|best_over_runs|best_figures|fours|sixes|overs|total|target)\}`)

var fitting = regexp.MustCompile(`(?i)\b(in|off|from|during|after|through|was|and) \{best_over\}`)

// plainSummary is the same facts put into fixed sentences, for when no AI can.
func plainSummary(blanks Blanks) (text string, highlights []string, by string) {
	text = "{team} made {total} in {overs}."
	if blanks["result"] != "" {
		text += " {result}."
	} else {
		text += " {opponent} need {target} to win."
	}
	for _, line := range []string{
		"{top_scorer} top scored with {top_score}.",
		"{best_bowler} was the pick of the bowlers with {best_figures}.",
		"The most expensive was {best_over}, which brought {best_over_runs}.",
		"The biggest partnership was worth {stand}.",
		"There were {fours} and {sixes}.",
	} {
		if filled, err := blanks.fill(line); err == nil && len(highlights) < 3 {
			highlights = append(highlights, filled)
		}
	}
	text, _ = blanks.fill(text)
	return text, highlights, "code"
}
