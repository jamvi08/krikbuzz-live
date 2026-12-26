// Command lines has an AI write the commentary collection, internal/story/lines.json. It
// asks only for kinds of balls that have too few lines, and keeps only lines that pass the
// checker. Read what it wrote before you commit it.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math/rand/v2"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ai"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/story"
)

const (
	file       = "internal/story/lines.json"
	perRequest = 12
)

type kind struct {
	id     string
	what   story.Delivery
	blanks []string
	must   []string
	seen   int
	lines  int // how many to ask for
}

func main() {
	collection, err := story.LoadCollection()
	if err != nil {
		log.Fatal(err)
	}
	english := collection.Words()
	if dictionary, err := os.Open("/usr/share/dict/words"); err == nil {
		for lines := bufio.NewScanner(dictionary); lines.Scan(); {
			if word := lines.Text(); word == strings.ToLower(word) { // names have a capital
				last := word[len(word)-1:]
				for _, form := range []string{word, word + "s", word + "ed", word + "ing", word + "d", // the dictionary has only "bowl"
					word + last + "ed", word + last + "ing", strings.TrimSuffix(word, "e") + "ing"} {
					english[form] = true
				}
			}
		}
	}

	var todo []kind
	for _, k := range kinds() {
		if have := len(collection[k.id]); have < k.wanted() {
			k.lines = k.wanted() - have + 2 // some will be dropped
			todo = append(todo, k)
		}
	}
	client := &ai.Client{
		// Writes better than the live models, and may take its time.
		Providers: ai.Providers("", os.Getenv("GEMINI_API_KEY")), PerTry: 3 * time.Minute,
		Models: []ai.Model{{Provider: ai.Gemini, ID: "gemini-3.6-flash", Effort: "low", Strict: true}},
	}
	var mu sync.Mutex
	var jobs sync.WaitGroup
	gate := make(chan struct{}, 3)
	for batch := range slices.Chunk(todo, perRequest) {
		jobs.Go(func() {
			gate <- struct{}{}
			defer func() { <-gate }()
			lines, err := write(client, batch)
			for try := 0; err != nil && try < 8; try++ {
				time.Sleep(10 * time.Second)
				lines, err = write(client, batch)
			}
			mu.Lock()
			defer mu.Unlock()
			for i, k := range batch {
				for _, line := range lines[i] {
					line = strings.ReplaceAll(strings.TrimSpace(line), "’", "'")
					if err := story.Check(line, k.what, english, story.Truths{}); err != nil {
						fmt.Printf("dropped (%s) %q: %v\n", k.id, line, err)
					} else if !slices.Contains(collection[k.id], line) && len(collection[k.id]) < k.wanted() {
						collection[k.id] = append(collection[k.id], line)
					}
				}
			}
			data, _ := json.MarshalIndent(collection, "", "\t")
			if err := os.WriteFile(file, append(data, '\n'), 0o644); err != nil {
				log.Fatal(err)
			}
		})
	}
	jobs.Wait()

	total, short := 0, 0
	for _, k := range kinds() {
		total += len(collection[k.id])
		if len(collection[k.id]) < k.wanted() {
			short++
		}
	}
	fmt.Printf("%d lines for %d kinds of balls; %d kinds could use more\n", total, len(kinds()), short)
}

// wanted is how many lines a kind of ball needs to not repeat itself within an innings.
func (k kind) wanted() int { return min(14, 6+k.seen/1500) }

// kinds bowls a lot of balls to find every kind there is, the most common first.
var kinds = sync.OnceValue(func() []kind {
	found := map[story.Delivery]*kind{}
	match := cricket.DemoMatch()
	state := cricket.NewLoop(match, 1, 0)
	rng := rand.New(rand.NewPCG(1, 1)).Float64
	for range 200_000 {
		ball, after, err := cricket.Simulate(match, state, rng, time.Now())
		if err != nil {
			log.Fatal(err)
		}
		state = after
		d := story.Describe(&ball)
		if found[d] == nil {
			found[d] = &kind{id: d.String(), what: d, must: story.Must(d)}
			for name := range story.Names(&ball) {
				found[d].blanks = append(found[d].blanks, "{"+name+"}")
			}
			slices.Sort(found[d].blanks)
		}
		found[d].seen++
	}
	var list []kind
	for _, k := range found {
		list = append(list, *k)
	}
	slices.SortFunc(list, func(a, b kind) int { return strings.Compare(a.id, b.id) })
	return list
})

func write(client *ai.Client, batch []kind) ([][]string, error) {
	type question struct {
		ID       int            `json:"id"`
		Delivery story.Delivery `json:"delivery"`
		Blanks   []string       `json:"blanks"`
		Must     []string       `json:"must,omitempty"`
		Lines    int            `json:"lines"`
	}
	var list []question
	for i, k := range batch {
		list = append(list, question{i + 1, k.what, k.blanks, k.must, k.lines})
	}
	data, _ := json.Marshal(list)
	var answer struct {
		Deliveries []struct {
			ID    int
			Lines []string
		}
	}
	err := client.Ask(context.Background(), ai.Request{
		Rules: story.LineRules, Data: string(data), MaxTokens: 16000, Temperature: 1,
		Schema: json.RawMessage(`{"type":"object","properties":{"deliveries":{"type":"array","items":{"type":"object",
			"properties":{"id":{"type":"integer"},"lines":{"type":"array","items":{"type":"string"}}},
			"required":["id","lines"],"additionalProperties":false}}},"required":["deliveries"],"additionalProperties":false}`),
	}, &answer)
	lines := make([][]string, len(batch))
	for _, d := range answer.Deliveries {
		if d.ID >= 1 && d.ID <= len(batch) {
			lines[d.ID-1] = d.Lines
		}
	}
	return lines, err
}
