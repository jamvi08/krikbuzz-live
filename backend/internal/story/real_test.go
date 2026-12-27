package story

import (
	"math/rand/v2"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ai"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// Asks the real models for lines and summaries, and shows them. It uses the free daily
// limit, so it only runs when asked for: npm run check:ai
func TestWritingWithRealAI(t *testing.T) {
	providers := ai.Providers(os.Getenv("GROQ_API_KEY"), os.Getenv("GEMINI_API_KEY"))
	if os.Getenv("CHECK_AI") == "" || len(providers) == 0 {
		t.Skip("set CHECK_AI=1 and the keys to run this")
	}
	match := cricket.DemoMatch()
	state := cricket.NewLoop(match, 1, 0)
	teller := &Teller{
		MatchID:   match.ID,
		Match:     func() *cricket.Match { return match },
		Lines:     &ai.Client{Providers: providers, PerTry: LinePerTry, Models: LineModels},
		Summaries: &ai.Client{Providers: providers, PerTry: SummaryPerTry, Models: SummaryModels},
	}
	if err := teller.Prepare(); err != nil {
		t.Fatal(err)
	}
	rng := rand.New(rand.NewPCG(uint64(time.Now().UnixNano()), 0)).Float64
	var jobs sync.WaitGroup
	var mu sync.Mutex
	asked, good, moments := 0, 0, map[string]int{}
	for state.Result == "" {
		ball, after, err := cricket.Simulate(match, state, rng, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		state = after
		if x := bigMoment(match, &ball, after); x != nil {
			kind := x.what.Result
			if len(x.truths.Numbers) > 0 {
				kind = "milestone"
			}
			if moments[kind]++; moments[kind] == 1 || after.Result != "" {
				asked++
				time.Sleep(3 * time.Second) // nearly as far apart as in a match
				jobs.Go(func() {
					began := time.Now()
					line, err := teller.fresh(t.Context(), x)
					mu.Lock()
					defer mu.Unlock()
					if err != nil {
						t.Logf("%-10s %4dms NOT USED %v", kind, time.Since(began).Milliseconds(), err)
						return
					}
					good++
					t.Logf("%-10s %4dms %s", kind, time.Since(began).Milliseconds(), line)
				})
			}
		}
		if after.Current().Done {
			jobs.Go(func() {
				began := time.Now()
				sum := teller.summarize(t.Context(), after)
				mu.Lock()
				defer mu.Unlock()
				t.Logf("summary by %s, %dms, %s %s\n%s\n- %s\n- %s\n- %s", sum.By, time.Since(began).Milliseconds(), sum.Team, sum.Score, sum.Text, sum.Highlights[0], sum.Highlights[1], sum.Highlights[2])
				if sum.By != "ai" {
					t.Error("no AI summary")
				}
			})
		}
	}
	jobs.Wait()
	if good*10 < asked*7 {
		t.Errorf("only %d of %d lines could be used", good, asked)
	}
}

// Shows a summary of each of many innings, to read through.
func TestSummariesWithRealAI(t *testing.T) {
	providers := ai.Providers(os.Getenv("GROQ_API_KEY"), os.Getenv("GEMINI_API_KEY"))
	if os.Getenv("CHECK_AI") == "" || len(providers) == 0 {
		t.Skip("set CHECK_AI=1 and the keys to run this")
	}
	teller := &Teller{MatchID: "demo", Match: cricket.DemoMatch, Summaries: &ai.Client{Providers: providers, PerTry: SummaryPerTry, Models: SummaryModels}}
	if err := teller.Prepare(); err != nil {
		t.Fatal(err)
	}
	byAI, innings := 0, 0
	bowl(t, uint64(time.Now().UnixNano()), 5000, func(_ *cricket.Ball, after *cricket.State) {
		if !after.Current().Done || innings == 10 {
			return
		}
		innings++
		began := time.Now()
		sum := teller.summarize(t.Context(), after)
		if sum.By == "ai" {
			byAI++
		}
		t.Logf("innings %d by %s, %dms\n%s\n- %s\n- %s\n- %s", sum.Innings, sum.By, time.Since(began).Milliseconds(), sum.Text, sum.Highlights[0], sum.Highlights[1], sum.Highlights[2])
		time.Sleep(4 * time.Second)
	})
	if byAI < 8 {
		t.Errorf("only %d of %d by the AI", byAI, innings)
	}
}
