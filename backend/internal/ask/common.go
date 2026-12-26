package ask

import (
	"slices"
	"strings"
	"unicode"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// The questions everyone asks need no AI, which saves the free limit for the others and
// keeps them working when no AI does. This must never guess: a question counts only if
// every one of its words is known here.

// asked says which words, in any order, make which question. The longest match wins.
var asked = map[string]string{
	"score": "score", "top scorer": "top_scorer", "highest scorer": "top_scorer", "leading scorer": "top_scorer",
	"most runs": "top_scorer", "highest score": "top_scorer", "top score": "top_scorer",
	"run rate": "run_rate", "current run rate": "run_rate", "required rate": "target", "required run rate": "target", "target": "target",
	"runs needed": "target", "runs need": "target", "last wicket": "wicket", "last wicket fall": "wicket", "last out": "wicket",
	"most wickets": "best_bowler", "best bowler": "best_bowler", "top wicket taker": "best_bowler", "leading wicket taker": "best_bowler",
	"most sixes": "most_sixes", "most fours": "most_fours", "wickets": "wickets_so_far", "wickets lost": "wickets_so_far",
	"partnership": "partnership", "current partnership": "partnership", "extras": "extras", "winning": "result", "won": "result", "winner": "result",
	"batting": "at_the_crease", "batting now": "at_the_crease", "strike": "at_the_crease", "bowling": "bowling_now", "bowling now": "bowling_now",
	"last ball": "last_ball", "last over": "over", "overs left": "overs_left", "balls left": "overs_left", "fastest ball": "fastest_ball",
	"batted first": "batted_first", "best over": "best_over", "expensive over most": "best_over",
}

// filler words change nothing about any question above.
var filler = words(`who what how which is s are was were has have had did do does the a an in on of at by from to for this that it they
	many much match game innings live please tell me show give now current currently right far so till yet hit scored got taken
	kya hai hain kaun kitna kitne ka ki ke abhi batao bhai bro`)

// of a player, these ask how they are doing.
var doing = words(`score scored runs doing made batting batted get got out player hit`)

func words(list string) map[string]bool {
	set := map[string]bool{}
	for _, w := range strings.Fields(list) {
		set[w] = true
	}
	return set
}

func tokens(question string) []string {
	return strings.FieldsFunc(strings.ToLower(question), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) && !unicode.IsMark(r) })
}

// common recognizes a question without an AI. ok is false if any word is unfamiliar.
func common(m *cricket.Match, question string) (q Query, ok bool) {
	list := tokens(question)
	if len(list) == 0 {
		return q, false
	}
	names := map[string]string{}
	for _, team := range m.Teams {
		for _, p := range team.Players {
			for _, part := range tokens(p.Name) {
				names[part] = p.Name
			}
		}
	}
	var rest []string
	for _, word := range list {
		if name := names[word]; name != "" {
			if q.Player != "" && q.Player != name {
				return q, false // two players: that needs reading
			}
			q.Player = name
		} else {
			rest = append(rest, word)
		}
	}
	if q.Player != "" {
		q.About = "player"
		return q, !slices.ContainsFunc(rest, func(w string) bool { return !filler[w] && !doing[w] })
	}
	best := 0
	for phrase, about := range asked {
		need := strings.Fields(phrase)
		if len(need) <= best || !containsAll(list, need) {
			continue
		}
		if slices.ContainsFunc(list, func(w string) bool { return !filler[w] && !slices.Contains(need, w) }) {
			continue
		}
		q.About, best = about, len(need)
	}
	return q, best > 0
}

func containsAll(list, need []string) bool {
	return !slices.ContainsFunc(need, func(w string) bool { return !slices.Contains(list, w) })
}
