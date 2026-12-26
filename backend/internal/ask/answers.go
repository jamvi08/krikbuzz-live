// Package ask answers questions about a match from its stored balls.
//
// An AI reads the question and picks from a fixed list what is being asked. That is all it
// does: every number and every name in an answer is looked up by the code in this file. A
// question that nothing on the list fits is refused.
package ask

import (
	"cmp"
	"fmt"
	"slices"
	"strings"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// Query is one thing to look up.
type Query struct {
	About string `json:"about"`
	// These narrow it down. Empty or 0 means nothing in particular was asked for.
	Player  string `json:"player"`
	Team    string `json:"team"`    // a team id
	Innings int    `json:"innings"` // 1 or 2
	Number  int    `json:"number"`  // which over or wicket, or how many players to list
}

// Data is what answers are made from.
type Data struct {
	Match *cricket.Match
	State *cricket.State
	Balls []cricket.Ball // of this repeat of the match
	Last  string         // how the previous match ended, if there was one
}

// Load works out the scoreboard from the stored balls of a match.
func Load(m *cricket.Match, balls []cricket.Ball, last string) (*Data, error) {
	state, err := cricket.Replay(m, balls)
	return &Data{Match: m, State: state, Balls: balls, Last: last}, err
}

// answers has everything that can be asked. "" means the data has no answer.
var answers = map[string]func(*Data, Query) string{
	"score":           (*Data).score,
	"result":          (*Data).result,
	"target":          (*Data).target,
	"run_rate":        (*Data).runRate,
	"top_scorer":      (*Data).topScorer,
	"most_fours":      (*Data).mostFours,
	"most_sixes":      (*Data).mostSixes,
	"best_strike":     (*Data).bestStrikeRate,
	"best_bowler":     (*Data).bestBowler,
	"best_economy":    (*Data).bestEconomy,
	"batting":         (*Data).batting,
	"bowling":         (*Data).bowling,
	"player":          (*Data).player,
	"at_the_crease":   (*Data).atTheCrease,
	"bowling_now":     (*Data).bowlingNow,
	"partnership":     (*Data).partnership,
	"wicket":          (*Data).wicket,
	"wickets_so_far":  (*Data).wickets,
	"extras":          (*Data).extras,
	"boundaries":      (*Data).boundaries,
	"dots":            (*Data).dots,
	"over":            (*Data).over,
	"best_over":       (*Data).bestOver,
	"last_ball":       (*Data).lastBall,
	"fastest_ball":    (*Data).fastestBall,
	"overs_left":      (*Data).oversLeft,
	"lineup":          (*Data).lineup,
	"batted_first":    (*Data).battedFirst,
	"match":           (*Data).about,
	"previous_result": (*Data).previousResult,
}

// Answer looks up what was asked, in the order it was asked.
func (d *Data) Answer(queries []Query) string {
	var parts []string
	for _, q := range queries {
		q = d.sensible(q)
		if look := answers[q.About]; look != nil {
			if part := look(d, q); part != "" && !slices.Contains(parts, part) {
				parts = append(parts, part)
			}
		}
	}
	return strings.Join(parts, " ")
}

// sensible drops what does not exist, such as a team that is not playing, and puts right
// what an AI easily mixes up.
func (d *Data) sensible(q Query) Query {
	if !slices.ContainsFunc(d.Match.Teams[:], func(t cricket.Team) bool { return t.ID == q.Team }) {
		q.Team = ""
	}
	if q.Innings != 1 && q.Innings != 2 {
		q.Innings = 0
	}
	// "How many sixes has Naik hit?" is about Naik, and not about who has hit the most.
	if about := map[string]string{
		"most_fours": "batting", "most_sixes": "batting", "best_strike": "batting", "best_economy": "bowling",
	}[q.About]; about != "" && q.Player != "" {
		q.About = about
	}
	return q
}

func (d *Data) now() *cricket.Innings { return d.State.Current() }

func (d *Data) name(team string) string { return d.Match.Team(team).Name }

// innings are the ones a question is about: all that have begun, unless it names one.
func (d *Data) innings(q Query, bowlers bool) (list []*cricket.Innings) {
	for i := range d.State.Innings {
		inn := &d.State.Innings[i]
		side := inn.Batting
		if bowlers {
			side = inn.Bowling
		}
		if (q.Innings == 0 || q.Innings == inn.Number) && (q.Team == "" || q.Team == side) {
			list = append(list, inn)
		}
	}
	return list
}

// notYet explains why there is nothing to say about an innings that has not begun.
func (d *Data) notYet(q Query) string {
	if len(d.State.Innings) == 1 && (q.Innings == 2 || q.Team == d.now().Bowling || q.Team != "") {
		return "The second innings has not started yet."
	}
	return "That has not happened yet in this match."
}

func total(inn *cricket.Innings) string { return fmt.Sprintf("%d/%d", inn.Runs, inn.Wickets) }

func overs(inn *cricket.Innings) string {
	if inn.Balls%6 == 0 {
		return cricket.Plural(inn.Balls/6, "over")
	}
	return cricket.OversText(inn.Balls) + " overs"
}

func (d *Data) score(q Query) string {
	if q.Innings == 0 && q.Team == "" {
		now := d.now()
		text := fmt.Sprintf("%s are %s after %s.", d.name(now.Batting), total(now), overs(now))
		switch {
		case d.State.Result != "":
			return fmt.Sprintf("%s made %s in %s. %s.", d.name(now.Batting), total(now), overs(now), d.State.Result)
		case now.Number == 2:
			return text + " " + d.need()
		case now.Done:
			return fmt.Sprintf("%s made %s in %s.", d.name(now.Batting), total(now), overs(now))
		}
		return text
	}
	var parts []string
	for _, inn := range d.innings(q, false) {
		verb, when := "are", "after"
		if inn.Done {
			verb, when = "made", "in"
		}
		parts = append(parts, fmt.Sprintf("%s %s %s %s %s.", d.name(inn.Batting), verb, total(inn), when, overs(inn)))
	}
	if len(parts) == 0 {
		return d.notYet(q)
	}
	return strings.Join(parts, " ")
}

func (d *Data) ballsLeft() int { return d.Match.Overs*6 - d.now().Balls }

func (d *Data) need() string {
	runs, left := *d.now().Target-d.now().Runs, d.ballsLeft()
	return fmt.Sprintf("They need %s from %s.", cricket.Plural(runs, "run"), cricket.Plural(left, "ball"))
}

func (d *Data) result(Query) string {
	now := d.now()
	switch {
	case d.State.Result != "":
		return string(d.State.Result) + "."
	case now.Number == 2:
		return fmt.Sprintf("Nobody has won yet. %s are %s chasing %d. %s", d.name(now.Batting), total(now), *now.Target, d.need())
	}
	return strings.TrimSpace(fmt.Sprintf("Nobody has won yet. %s are %s after %s in the first innings. %s",
		d.name(now.Batting), total(now), overs(now), d.previousResult(Query{})))
}

func (d *Data) previousResult(Query) string {
	if d.Last == "" {
		return ""
	}
	return "The match before this one ended like this: " + d.Last + "."
}

func (d *Data) target(Query) string {
	now := d.now()
	switch {
	case d.State.Result != "":
		return fmt.Sprintf("The target was %d. %s.", *now.Target, d.State.Result)
	case now.Number == 2:
		return fmt.Sprintf("%s are chasing %d. %s The required rate is %.2f runs an over.",
			d.name(now.Batting), *now.Target, d.need(), cricket.RunRate(*now.Target-now.Runs, d.ballsLeft()))
	case now.Done:
		return fmt.Sprintf("%s need %d to win.", d.name(now.Bowling), now.Runs+1)
	}
	return fmt.Sprintf("There is no target yet, because %s are still batting first. They are %s after %s.", d.name(now.Batting), total(now), overs(now))
}

func (d *Data) runRate(q Query) string {
	if q.Innings == 0 && q.Team == "" {
		q.Innings = d.now().Number
	}
	var parts []string
	for _, inn := range d.innings(q, false) {
		verb := "are scoring"
		if inn.Done {
			verb = "scored"
		}
		parts = append(parts, fmt.Sprintf("%s %s at %.2f runs an over.", d.name(inn.Batting), verb, cricket.RunRate(inn.Runs, inn.Balls)))
	}
	if len(parts) == 0 {
		return d.notYet(q)
	}
	if now := d.now(); now.Number == 2 && !now.Done && q.Innings == 2 {
		parts = append(parts, fmt.Sprintf("They need %.2f.", cricket.RunRate(*now.Target-now.Runs, d.ballsLeft())))
	}
	return strings.Join(parts, " ")
}

type batter struct {
	cricket.BatterLine
	team string
}

type bowler struct {
	cricket.BowlerLine
	team string
}

func (d *Data) batters(q Query) (list []batter) {
	for _, inn := range d.innings(q, false) {
		for _, b := range inn.Batters {
			list = append(list, batter{b, inn.Batting})
		}
	}
	return list
}

func (d *Data) bowlers(q Query) (list []bowler) {
	for _, inn := range d.innings(q, true) {
		for _, b := range inn.Bowlers {
			list = append(list, bowler{b, inn.Bowling})
		}
	}
	return list
}

// leaders returns the best by some measure, with everyone who shares the last place. A
// question for the top 3 gives 3 lines.
func leaders[T any](list []T, count int, better func(a, b T) int) []T {
	slices.SortStableFunc(list, better)
	count = min(max(count, 1), 5, len(list))
	for count > 0 && count < len(list) && count < 5 && better(list[count-1], list[count]) == 0 {
		count++
	}
	return list[:count]
}

// join lists things the way people do: "a, b and c".
func join(parts []string) string {
	if len(parts) < 2 {
		return strings.Join(parts, "")
	}
	return strings.Join(parts[:len(parts)-1], ", ") + " and " + parts[len(parts)-1]
}

// scope says which part of the match an answer is about, if the question was about a part.
func (d *Data) scope(q Query) string {
	switch {
	case q.Team != "":
		return " for " + d.name(q.Team)
	case q.Innings != 0:
		return fmt.Sprintf(" in the %s innings", []string{"", "first", "second"}[q.Innings])
	}
	return " in this match"
}

// rank answers "who has the most" in one sentence, for one leader, several, or a tie.
func (d *Data) rank(q Query, what string, lines []string) string {
	if len(lines) == 0 {
		return d.notYet(q)
	}
	if q.Number > 1 {
		return fmt.Sprintf("%s%s: %s.", capital(what), d.scope(q), join(lines))
	}
	if len(lines) > 1 {
		return fmt.Sprintf("%s%s is shared by %s.", capital(what), d.scope(q), join(lines))
	}
	return fmt.Sprintf("%s%s: %s.", capital(what), d.scope(q), lines[0])
}

func capital(s string) string { return strings.ToUpper(s[:1]) + s[1:] }

func (d *Data) topScorer(q Query) string {
	list := leaders(slices.DeleteFunc(d.batters(q), func(b batter) bool { return b.Runs == 0 }), q.Number,
		func(a, b batter) int { return b.Runs - a.Runs })
	var lines []string
	for _, b := range list {
		lines = append(lines, fmt.Sprintf("%s with %d from %s", b.Name, b.Runs, cricket.Plural(b.Balls, "ball")))
	}
	if len(lines) == 1 && q.Number < 2 {
		return fmt.Sprintf("%s is the top scorer%s, with %d from %s.", list[0].Name, d.scope(q), list[0].Runs, cricket.Plural(list[0].Balls, "ball"))
	}
	return d.rank(q, "most runs", lines)
}

func (d *Data) mostHits(q Query, one, many string, count func(batter) int) string {
	batters := d.batters(q)
	if len(batters) == 0 {
		return d.notYet(q)
	}
	list := leaders(slices.DeleteFunc(batters, func(b batter) bool { return count(b) == 0 }), q.Number,
		func(a, b batter) int { return count(b) - count(a) })
	if len(list) == 0 {
		return fmt.Sprintf("Nobody has hit a %s yet%s.", one, d.scope(q))
	}
	var lines []string
	for _, b := range list {
		lines = append(lines, fmt.Sprintf("%s with %s", b.Name, cricket.PluralOf(count(b), one, many)))
	}
	return d.rank(q, "most "+many, lines)
}

func (d *Data) mostFours(q Query) string {
	return d.mostHits(q, "four", "fours", func(b batter) int { return b.Fours })
}

func (d *Data) mostSixes(q Query) string {
	return d.mostHits(q, "six", "sixes", func(b batter) int { return b.Sixes })
}

func strikeRate(b cricket.BatterLine) float64 {
	return float64(b.Runs*100) / float64(max(1, b.Balls))
}

const enoughBalls = 6 // for a rate to mean something

func (d *Data) bestStrikeRate(q Query) string {
	list := leaders(slices.DeleteFunc(d.batters(q), func(b batter) bool { return b.Balls < enoughBalls }), q.Number,
		func(a, b batter) int { return cmp.Compare(strikeRate(b.BatterLine), strikeRate(a.BatterLine)) })
	var lines []string
	for _, b := range list {
		lines = append(lines, fmt.Sprintf("%s with %.1f, making %d from %s", b.Name, strikeRate(b.BatterLine), b.Runs, cricket.Plural(b.Balls, "ball")))
	}
	return d.rank(q, fmt.Sprintf("best strike rate from at least %d balls", enoughBalls), lines)
}

func figures(b cricket.BowlerLine) string {
	return fmt.Sprintf("%s for %d in %s overs", cricket.Plural(b.Wickets, "wicket"), b.Runs, cricket.OversText(b.Balls))
}

func (d *Data) bestBowler(q Query) string {
	bowlers := d.bowlers(q)
	if len(bowlers) == 0 {
		return d.notYet(q)
	}
	list := leaders(slices.DeleteFunc(bowlers, func(b bowler) bool { return b.Wickets == 0 }), q.Number, func(a, b bowler) int {
		return cmp.Or(b.Wickets-a.Wickets, a.Runs-b.Runs)
	})
	if len(list) == 0 {
		return fmt.Sprintf("Nobody has taken a wicket yet%s.", d.scope(q))
	}
	var lines []string
	for _, b := range list {
		lines = append(lines, b.Name+" with "+figures(b.BowlerLine))
	}
	return d.rank(q, "best bowling", lines)
}

func (d *Data) bestEconomy(q Query) string {
	economy := func(b bowler) float64 { return float64(b.Runs*6) / float64(b.Balls) }
	list := leaders(slices.DeleteFunc(d.bowlers(q), func(b bowler) bool { return b.Balls < enoughBalls }), q.Number,
		func(a, b bowler) int { return cmp.Compare(economy(a), economy(b)) })
	var lines []string
	for _, b := range list {
		lines = append(lines, fmt.Sprintf("%s with %.2f runs an over, %s", b.Name, economy(b), figures(b.BowlerLine)))
	}
	return d.rank(q, "best economy from at least one over", lines)
}

func (d *Data) teamOf(player string) (team *cricket.Team, p cricket.Player) {
	for i := range d.Match.Teams {
		for _, p := range d.Match.Teams[i].Players {
			if p.Name == player {
				return &d.Match.Teams[i], p
			}
		}
	}
	return nil, p
}

func (d *Data) player(q Query) string {
	team, p := d.teamOf(q.Player)
	if team == nil {
		return ""
	}
	parts := []string{d.batting(q)}
	if p.Bowls != "" {
		parts = append(parts, d.bowling(q))
	}
	return strings.Join(parts, " ")
}

func (d *Data) batting(q Query) string {
	team, _ := d.teamOf(q.Player)
	if team == nil {
		return ""
	}
	for _, b := range d.batters(Query{Team: team.ID}) {
		if b.Name != q.Player {
			continue
		}
		hits := join(slices.DeleteFunc([]string{
			some(b.Fours, "four", "fours"), some(b.Sixes, "six", "sixes")}, func(s string) bool { return s == "" }))
		if hits != "" {
			hits = ", with " + hits
		}
		if b.Out == nil {
			if b.Balls == 0 {
				return b.Name + " is batting but has not faced a ball yet."
			}
			verb := "is"
			if d.now().Done || d.now().Batting != team.ID {
				verb = "finished"
			}
			return fmt.Sprintf("%s %s %d not out from %s%s, a strike rate of %.1f.", b.Name, verb, b.Runs, cricket.Plural(b.Balls, "ball"), hits, strikeRate(b.BatterLine))
		}
		return fmt.Sprintf("%s made %d from %s%s, and was %s.", b.Name, b.Runs, cricket.Plural(b.Balls, "ball"), hits, howOut(b.Out))
	}
	if len(d.innings(Query{Team: team.ID}, false)) > 0 && (d.now().Done || d.now().Batting != team.ID) {
		return q.Player + " did not get to bat in this match."
	}
	return q.Player + " has not batted yet in this match."
}

func some(n int, one, many string) string {
	if n == 0 {
		return ""
	}
	return cricket.PluralOf(n, one, many)
}

func howOut(out *cricket.Dismissal) string {
	switch out.Kind {
	case cricket.Caught:
		return fmt.Sprintf("caught by %s off %s", out.Fielder, out.Bowler)
	case cricket.Stumped:
		return fmt.Sprintf("stumped by %s off %s", out.Fielder, out.Bowler)
	case cricket.RunOut:
		return fmt.Sprintf("run out by %s", out.Fielder)
	case cricket.LBW:
		return "lbw to " + out.Bowler
	}
	return "bowled by " + out.Bowler
}

func (d *Data) bowling(q Query) string {
	team, p := d.teamOf(q.Player)
	if team == nil {
		return ""
	}
	for _, b := range d.bowlers(Query{Team: team.ID}) {
		if b.Name == q.Player {
			return fmt.Sprintf("%s has bowled %s overs, taking %s for %s.", b.Name, cricket.OversText(b.Balls),
				cricket.Plural(b.Wickets, "wicket"), cricket.Plural(b.Runs, "run"))
		}
	}
	if p.Bowls == "" {
		return q.Player + " does not bowl."
	}
	return q.Player + " has not bowled yet in this match."
}

func (d *Data) atTheCrease(Query) string {
	now := d.now()
	if now.Done {
		return d.over_(now)
	}
	var lines []string
	for _, b := range now.Batters {
		if b.Out == nil {
			line := fmt.Sprintf("%s on %d from %s", b.Name, b.Runs, cricket.Plural(b.Balls, "ball"))
			if cricket.Maybe(b.Name) == now.Striker {
				line += " and on strike"
			}
			lines = append(lines, line)
		}
	}
	return fmt.Sprintf("Batting now for %s: %s.", d.name(now.Batting), strings.Join(lines, ", and "))
}

func (d *Data) over_(now *cricket.Innings) string {
	return fmt.Sprintf("Nobody right now. %s finished on %s.", d.name(now.Batting), total(now))
}

func (d *Data) bowlingNow(Query) string {
	now := d.now()
	if now.Done {
		return d.over_(now)
	}
	if now.Over.Bowler == "" {
		return d.notYet(Query{})
	}
	verb := "is bowling"
	if d.State.OverEnded() {
		verb = "bowled the last over"
	}
	for _, b := range now.Bowlers {
		if cricket.Maybe(b.Name) == now.Over.Bowler {
			return fmt.Sprintf("%s %s for %s, with %s so far.", b.Name, verb, d.name(now.Bowling), figures(b))
		}
	}
	return ""
}

func (d *Data) partnership(Query) string {
	now := d.now()
	if now.Done && now.Wickets == len(d.Match.Team(now.Batting).Players)-1 {
		return d.over_(now)
	}
	var names []string
	for _, b := range now.Batters {
		if b.Out == nil {
			names = append(names, b.Name)
		}
	}
	return fmt.Sprintf("%s have put on %s from %s together.", join(names),
		cricket.Plural(now.Partnership.Runs, "run"), cricket.Plural(now.Partnership.Balls, "ball"))
}

// wicket tells how one fell: the last one, unless a number is given.
func (d *Data) wicket(q Query) string {
	var fell []string
	innings := d.innings(q, false)
	if len(innings) == 0 {
		return d.notYet(q)
	}
	inn := innings[len(innings)-1]
	for _, w := range inn.FallOf {
		for _, b := range inn.Batters {
			if b.Name == w.Player {
				fell = append(fell, fmt.Sprintf("%s was %s for %d. That was wicket %d for %s, at %d after %s overs.",
					b.Name, howOut(b.Out), b.Runs, w.Wicket, d.name(inn.Batting), w.Runs, w.Overs))
			}
		}
	}
	switch {
	case len(fell) == 0:
		return fmt.Sprintf("%s have not lost a wicket yet.", d.name(inn.Batting))
	case q.Number < 0 || q.Number > len(fell):
		return fmt.Sprintf("%s have lost only %s.", d.name(inn.Batting), cricket.Plural(len(fell), "wicket"))
	case q.Number > 0:
		return fell[q.Number-1]
	}
	return fell[len(fell)-1]
}

// each says something about every innings a question is about.
func (d *Data) each(q Query, say func(*cricket.Innings) string) string {
	var parts []string
	for _, inn := range d.innings(q, false) {
		parts = append(parts, say(inn))
	}
	if len(parts) == 0 {
		return d.notYet(q)
	}
	return strings.Join(parts, " ")
}

func (d *Data) wickets(q Query) string {
	return d.each(q, func(inn *cricket.Innings) string {
		return fmt.Sprintf("%s have lost %s.", d.name(inn.Batting), cricket.Plural(inn.Wickets, "wicket"))
	})
}

func (d *Data) extras(q Query) string {
	return d.each(q, func(inn *cricket.Innings) string {
		e := inn.Extras
		all := e.Wide + e.NoBall + e.Bye + e.LegBye
		if all == 0 {
			return fmt.Sprintf("%s have not been given any extras.", d.name(inn.Batting))
		}
		parts := join(slices.DeleteFunc([]string{fmt.Sprintf("%d from wides", e.Wide), fmt.Sprintf("%d from no-balls", e.NoBall),
			fmt.Sprintf("%d from byes", e.Bye), fmt.Sprintf("%d from leg-byes", e.LegBye)}, func(s string) bool { return strings.HasPrefix(s, "0 ") }))
		return fmt.Sprintf("%s have %s: %s.", d.name(inn.Batting), cricket.Plural(all, "extra"), parts)
	})
}

func (d *Data) boundaries(q Query) string {
	return d.each(q, func(inn *cricket.Innings) string {
		fours, sixes := 0, 0
		for _, b := range inn.Batters {
			fours, sixes = fours+b.Fours, sixes+b.Sixes
		}
		return fmt.Sprintf("%s have hit %s and %s.", d.name(inn.Batting), cricket.PluralOf(fours, "four", "fours"), cricket.PluralOf(sixes, "six", "sixes"))
	})
}

func (d *Data) dots(q Query) string {
	return d.each(q, func(inn *cricket.Innings) string {
		count := 0
		for _, b := range d.Balls {
			if b.Innings == inn.Number && b.Legal && b.Runs == 0 {
				count++
			}
		}
		return fmt.Sprintf("%s have faced %s.", d.name(inn.Batting), cricket.Plural(count, "dot ball"))
	})
}

// over tells about one: the last one that was finished, unless a number is given.
func (d *Data) over(q Query) string {
	innings := d.innings(q, false)
	if len(innings) == 0 {
		return d.notYet(q)
	}
	inn := innings[len(innings)-1]
	number := q.Number
	if number == 0 {
		number = len(inn.OverRuns)
		if number == 0 {
			number = 1
		}
	}
	if number < 0 || number > d.Match.Overs {
		return fmt.Sprintf("An innings has %d overs.", d.Match.Overs)
	}
	if number > max(inn.Over.Number, 1) || inn.Over.Number == 0 {
		return fmt.Sprintf("Over %d of the %s innings has not been bowled.", number, []string{"", "first", "second"}[inn.Number])
	}
	runs, wickets, by := 0, 0, ""
	for _, b := range d.Balls {
		if b.Innings == inn.Number && b.Over == number {
			runs, by = runs+b.Runs, b.Bowler
			if b.Wicket != nil {
				wickets++
			}
		}
	}
	verb := "brought"
	if number > len(inn.OverRuns) {
		verb = "is still going, and has brought"
	}
	text := fmt.Sprintf("Over %d to %s, bowled by %s, %s %s", number, d.name(inn.Batting), by, verb, cricket.Plural(runs, "run"))
	if wickets > 0 {
		text += " and " + cricket.Plural(wickets, "wicket")
	}
	return text + "."
}

func (d *Data) bestOver(q Query) string {
	runs, where := -1, ""
	for _, inn := range d.innings(q, false) {
		for i, r := range inn.OverRuns {
			if r > runs {
				runs, where = r, d.over(Query{Innings: inn.Number, Number: i + 1})
			}
		}
	}
	if runs < 0 {
		return "No over has been finished yet."
	}
	return "The most expensive over" + d.scope(q) + ": " + where
}

func (d *Data) lastBall(Query) string {
	if len(d.Balls) == 0 {
		return "No ball has been bowled yet."
	}
	b := d.Balls[len(d.Balls)-1]
	var what string
	switch {
	case b.Wicket != nil:
		out := &cricket.Dismissal{Kind: b.Wicket.Kind, Bowler: b.Bowler, Fielder: b.Wicket.Fielder}
		what = fmt.Sprintf("a wicket, %s %s", b.Wicket.Player, howOut(out))
	case b.Extra == cricket.Wide:
		what = "a wide, for " + cricket.Plural(b.Runs, "run")
	case b.Extra == cricket.NoBall:
		what = "a no-ball, for " + cricket.Plural(b.Runs, "run")
	case b.Extra == cricket.Bye:
		what = cricket.Plural(b.Extras, "bye")
	case b.Extra == cricket.LegBye:
		what = cricket.Plural(b.Extras, "leg-bye")
	case b.Runs == 0:
		what = "no run"
	default:
		what = cricket.Plural(b.Runs, "run")
	}
	return fmt.Sprintf("The last ball, from %s to %s, was %s. %s are %d/%d.", b.Bowler, b.Batter, what, d.name(d.now().Batting), b.Score.Runs, b.Score.Wickets)
}

func (d *Data) fastestBall(q Query) string {
	var best *cricket.Ball
	for i := range d.Balls {
		if b := &d.Balls[i]; (q.Innings == 0 || b.Innings == q.Innings) && (q.Player == "" || q.Player == b.Bowler) && (best == nil || b.Speed > best.Speed) {
			best = b
		}
	}
	if best == nil {
		return d.notYet(q)
	}
	return fmt.Sprintf("The fastest ball was %d km/h, from %s to %s in over %d of the %s innings.",
		best.Speed, best.Bowler, best.Batter, best.Over, []string{"", "first", "second"}[best.Innings])
}

func (d *Data) oversLeft(Query) string {
	now := d.now()
	if now.Done {
		return d.over_(now)
	}
	left := d.ballsLeft()
	return fmt.Sprintf("%s have %s left, which is %s overs.", d.name(now.Batting), cricket.Plural(left, "ball"), cricket.OversText(left))
}

func (d *Data) lineup(q Query) string {
	var parts []string
	for _, team := range d.Match.Teams {
		if q.Team == "" || q.Team == team.ID {
			var names []string
			for _, p := range team.Players {
				names = append(names, p.Name)
			}
			parts = append(parts, fmt.Sprintf("%s: %s.", team.Name, join(names)))
		}
	}
	return strings.Join(parts, " ")
}

func (d *Data) battedFirst(Query) string {
	return d.name(d.State.Innings[0].Batting) + " batted first."
}

func (d *Data) about(Query) string {
	return fmt.Sprintf("%s, %d overs a side, at %s.", d.Match.Title, d.Match.Overs, d.Match.Venue)
}
