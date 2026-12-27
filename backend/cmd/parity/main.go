// Parity plays 200 matches and prints the teams, then every ball with, at chosen
// points, the scoreboard the Go rules gave. web/test/parity.test.ts replays the balls through
// the browser's rules and checks that both agree. With the argument "hand" the matches are
// small ones that somebody scores by hand, with everything a scorer can come up with.
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"log"
	"math/rand/v2"
	"os"
	"slices"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

type line struct {
	Ball  cricket.Ball   `json:"ball"`
	State *cricket.State `json:"state,omitempty"`
}

func main() {
	out := bufio.NewWriter(os.Stdout)
	defer out.Flush()
	encoder := json.NewEncoder(out)
	rng := rand.New(rand.NewPCG(42, 0))
	match := cricket.DemoMatch()
	next := func(state *cricket.State) (cricket.Ball, *cricket.State, error) {
		return cricket.Simulate(match, state, rng.Float64, time.Unix(0, 0))
	}
	if slices.Contains(os.Args, "hand") {
		match.Overs = 3
		for i := range match.Teams { // the wicket-keeper and four who bowl
			t := &match.Teams[i]
			t.Players = slices.Concat(slices.DeleteFunc(slices.Clone(t.Players[:5]), func(p cricket.Player) bool { return p.Role != "wk" }), t.Players[5:9])
		}
		if err := match.Check(); err != nil {
			log.Fatal(err)
		}
		next = func(state *cricket.State) (cricket.Ball, *cricket.State, error) { return byHand(match, state, rng) }
	}
	if err := encoder.Encode(match); err != nil {
		log.Fatal(err)
	}
	state := cricket.NewLoop(match, 1, 0)
	for state.Loop < 200 || state.Result == "" {
		ball, after, err := next(state)
		if err != nil {
			log.Fatal(err)
		}
		state = after
		l := line{Ball: ball}
		// Every ball of the first 10 matches, then the end of every innings.
		if state.Loop <= 10 || state.Current().Done {
			l.State = state
		}
		if err := encoder.Encode(l); err != nil {
			log.Fatal(err)
		}
	}
}

// byHand scores something at random that the rules allow.
func byHand(m *cricket.Match, state *cricket.State, rng *rand.Rand) (cricket.Ball, *cricket.State, error) {
	pick := func(of ...string) string { return of[rng.IntN(len(of))] }
	everyone := slices.Concat(m.Teams[0].Players, m.Teams[1].Players)
	for {
		play := cricket.Play{
			Bowler: everyone[rng.IntN(len(everyone))].Name,
			Extra:  pick("", "", "", "", cricket.Wide, cricket.NoBall, cricket.Bye, cricket.LegBye),
			Runs:   rng.IntN(7),
		}
		if rng.IntN(4) == 0 {
			play.Wicket = &cricket.Wicket{
				Kind:    pick(cricket.Bowled, cricket.Caught, cricket.LBW, cricket.RunOut, cricket.Stumped),
				Player:  everyone[rng.IntN(len(everyone))].Name,
				Fielder: cricket.Maybe(everyone[rng.IntN(len(everyone))].Name),
			}
		}
		ball, after, err := cricket.Record(m, state, play, time.Unix(0, 0))
		if _, refused := errors.AsType[cricket.Refused](err); !refused {
			return ball, after, err
		}
	}
}
