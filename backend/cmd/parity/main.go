// Parity plays 200 matches and prints the teams, then every ball with, at chosen
// points, the scoreboard the Go rules gave. web/test/parity.test.ts replays the balls through
// the browser's rules and checks that both agree.
package main

import (
	"bufio"
	"encoding/json"
	"log"
	"math/rand/v2"
	"os"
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
	rng := rand.New(rand.NewPCG(42, 0)).Float64
	match := cricket.DemoMatch()
	if err := encoder.Encode(match); err != nil {
		log.Fatal(err)
	}
	state := cricket.NewLoop(match, 1, 0)
	for state.Loop < 200 || state.Result == "" {
		ball, next, err := cricket.Simulate(match, state, rng, time.Unix(0, 0))
		if err != nil {
			log.Fatal(err)
		}
		state = next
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
