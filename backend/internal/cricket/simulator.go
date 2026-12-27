package cricket

import (
	"crypto/rand"
	"encoding/binary"
	"slices"
	"strconv"
	"time"
)

// Rng returns a number from 0 up to, but not including, 1.
type Rng func() float64

// SecureRng cannot be predicted, which matters because fans win points by guessing.
func SecureRng() float64 {
	var b [8]byte
	rand.Read(b[:])
	return float64(binary.LittleEndian.Uint64(b[:])>>11) / (1 << 53)
}

type stroke struct {
	shot    string
	zones   []string
	lengths []string
}

var (
	full  = []string{"full", "half-volley", "yorker"}
	short = []string{"short", "back of a length"}
	good  = []string{"good length", "back of a length", "full"}

	sixes = []stroke{
		{"lofted drive", []string{"long-off", "long-on", "extra cover"}, []string{"full", "half-volley"}},
		{"pull", []string{"deep mid-wicket", "deep square leg"}, short},
		{"slog sweep", []string{"deep mid-wicket", "cow corner"}, []string{"full", "good length"}},
		{"pick-up flick", []string{"deep square leg", "fine leg"}, []string{"full", "good length"}},
	}
	fours = []stroke{
		{"cover drive", []string{"cover", "extra cover"}, []string{"full", "half-volley"}},
		{"straight drive", []string{"long-off", "long-on"}, []string{"full", "half-volley"}},
		{"square cut", []string{"point", "backward point"}, short},
		{"pull", []string{"mid-wicket", "square leg"}, short},
		{"flick", []string{"fine leg", "mid-wicket"}, []string{"full", "good length"}},
		{"late cut", []string{"third man"}, []string{"good length", "back of a length"}},
	}
	runs = []stroke{
		{"push", []string{"cover", "mid-off", "mid-on"}, good},
		{"tuck", []string{"mid-wicket", "square leg"}, good},
		{"drive", []string{"long-off", "long-on", "sweeper cover"}, full},
		{"dab", []string{"third man", "backward point"}, []string{"good length", "back of a length"}},
		{"pull", []string{"deep square leg", "deep mid-wicket"}, short},
	}
	dots = []stroke{
		{"defended", nil, good},
		{"beaten outside off", nil, []string{"good length", "back of a length"}},
		{"driven straight to the fielder", []string{"cover", "mid-off"}, full},
		{"left alone", nil, []string{"good length", "back of a length"}},
		{"dug out", nil, []string{"yorker"}},
	}
	catches = []stroke{
		{"mistimed pull", []string{"deep mid-wicket", "deep square leg"}, short},
		{"lofted drive", []string{"long-off", "long-on"}, []string{"full", "half-volley"}},
		{"miscued slog", []string{"long-on", "cow corner"}, []string{"good length", "full"}},
		{"loose drive", []string{"cover", "backward point"}, []string{"full", "good length"}},
	}
)

func pick[T any](rng Rng, items []T) T { return items[int(rng()*float64(len(items)))] }

type option struct {
	name   string
	weight float64
}

// weighted picks one option; an option with twice the weight comes up twice as often.
func weighted(rng Rng, options ...option) string {
	total := 0.0
	for _, o := range options {
		total += o.weight
	}
	roll := rng() * total
	for _, o := range options {
		if roll -= o.weight; roll < 0 {
			return o.name
		}
	}
	return options[0].name
}

func weightedRuns(rng Rng, options ...option) int {
	n, _ := strconv.Atoi(weighted(rng, options...))
	return n
}

func chooseBowler(m *Match, inn *Innings, team *Team, rng Rng) string {
	quota := (m.Overs + 4) / 5 * 6 // a fifth of the overs each, so 4 in a T20
	var options, tired []option
	for _, p := range team.Players {
		if p.Bowls == "" || Maybe(p.Name) == inn.Over.Bowler {
			continue
		}
		weight := 1.0
		if p.Role == "bowl" {
			weight = 2 // specialists are twice as likely to get the ball as all-rounders
		}
		i := slices.IndexFunc(inn.Bowlers, func(b BowlerLine) bool { return b.Name == p.Name })
		if i >= 0 && inn.Bowlers[i].Balls >= quota {
			tired = append(tired, option{p.Name, weight})
			continue
		}
		options = append(options, option{p.Name, weight})
	}
	if options == nil {
		options = tired // a team with few bowlers has to go over the limit
	}
	return weighted(rng, options...)
}

// aggression is how hard the batting side is attacking; 1 is normal.
func aggression(m *Match, inn *Innings) float64 {
	total := m.Overs * 6
	if inn.Target != nil {
		required := float64((*inn.Target-inn.Runs)*6) / float64(total-inn.Balls)
		return min(1.7, max(0.75, required/8.5))
	}
	switch progress := float64(inn.Balls) / float64(total); {
	case progress < 0.3:
		return 1.1
	case progress < 0.75:
		return 0.9
	}
	return 1.4
}

func (t *Team) player(name string) Player {
	return t.Players[slices.IndexFunc(t.Players, func(p Player) bool { return p.Name == name })]
}

// Conditions tilt what the simulator bowls. Empty, they are an even match on a fair pitch.
type Conditions struct {
	Pitch     string // "batting" or "bowling", for whom it is good
	Favourite string // the id of the stronger team
}

// help is how much the conditions are worth to the side that is batting; 1 is nothing.
func (c Conditions) help(inn *Innings) float64 {
	help := map[string]float64{"": 1, "batting": 1.3, "bowling": 0.75}[c.Pitch]
	switch c.Favourite {
	case inn.Batting:
		help *= 1.3
	case inn.Bowling:
		help *= 0.75
	}
	return help
}

// Simulate bowls the next ball and returns it with the scoreboard it leads to.
func Simulate(m *Match, current *State, rng Rng, now time.Time) (Ball, *State, error) {
	return Conditions{}.Simulate(m, current, rng, now)
}

// Simulate is the same under these conditions.
func (c Conditions) Simulate(m *Match, current *State, rng Rng, now time.Time) (Ball, *State, error) {
	b, before := delivery(m, current, now)
	inn := before.Current()
	fielding := m.Team(inn.Bowling)
	if inn.Over.Number != b.Over {
		b.Bowler = chooseBowler(m, inn, fielding, rng)
	}
	bowler := fielding.player(b.Bowler)
	batter := m.Team(inn.Batting).player(b.Batter)

	attack := aggression(m, inn)
	skill := 1.05
	switch batter.Role {
	case "bowl":
		skill = 0.5
	case "all":
		skill = 0.9
	}
	skill *= c.help(inn)
	outcome := weighted(rng,
		option{"0", 33 / attack},
		option{"1", 38},
		option{"2", 6.5},
		option{"3", 0.4},
		option{"4", 11 * attack * skill},
		option{"6", 5.5 * attack * attack * skill},
		option{"wicket", 5 * attack / skill},
		option{Wide, 3.2},
		option{NoBall, 0.5},
		option{Bye, 0.5},
		option{LegBye, 1},
	)

	var played *stroke
	play := func(options []stroke) { s := pick(rng, options); played = &s }

	switch outcome {
	case "0":
		play(dots)
	case "1", "2", "3":
		b.RunsBat, _ = strconv.Atoi(outcome)
		play(runs)
	case "4":
		b.RunsBat = 4
		play(fours)
	case "6":
		b.RunsBat = 6
		play(sixes)
	case Wide:
		b.Extra, b.Legal = Wide, false
		b.Extras = weightedRuns(rng, option{"1", 90}, option{"2", 6}, option{"5", 4})
	case NoBall:
		b.Extra, b.Legal, b.Extras = NoBall, false, 1
		b.RunsBat = weightedRuns(rng, option{"0", 45}, option{"1", 30}, option{"4", 15}, option{"6", 10})
		switch b.RunsBat {
		case 1:
			play(runs)
		case 4:
			play(fours)
		case 6:
			play(sixes)
		}
	case Bye, LegBye:
		b.Extra = Maybe(outcome)
		b.Extras = weightedRuns(rng, option{"1", 80}, option{"4", 20})
	case "wicket":
		b.Wicket = &Wicket{Player: b.Batter}
		stumped := 0.0
		if bowler.Bowls == "spin" {
			stumped = 8
		}
		b.Wicket.Kind = weighted(rng,
			option{Caught, 60}, option{Bowled, 18}, option{LBW, 10}, option{RunOut, 7}, option{Stumped, stumped})
		if inn.FreeHit {
			b.Wicket.Kind = RunOut // the only way to be out off a free hit
		}
		var outfield []Player
		for _, p := range fielding.Players {
			if p.Role == "wk" {
				if b.Wicket.Kind == Stumped {
					b.Wicket.Fielder = Maybe(p.Name)
				}
			} else if p.Name != bowler.Name {
				outfield = append(outfield, p)
			}
		}
		switch b.Wicket.Kind {
		case Caught:
			play(catches)
			b.Wicket.Fielder = Maybe(pick(rng, outfield).Name)
		case RunOut:
			play(runs)
			b.Wicket.Fielder = Maybe(pick(rng, outfield).Name)
			if rng() < 0.5 {
				b.RunsBat = 1
			}
			if rng() < 0.5 {
				b.Wicket.Player = b.NonStriker
			}
		}
	}
	if played != nil {
		b.Shot, b.Length = Maybe(played.shot), pick(rng, played.lengths)
		if len(played.zones) > 0 {
			b.Zone = Maybe(pick(rng, played.zones))
		}
	} else {
		b.Length = pick(rng, good)
	}
	if bowler.Bowls == "pace" {
		b.Speed = 126 + int(rng()*23)
	} else {
		b.Speed = 78 + int(rng()*18)
	}

	return finish(m, before, b)
}
