package ask

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ai"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

// Models that read questions, best first.
var Models = []ai.Model{
	{Provider: ai.Groq, ID: "openai/gpt-oss-120b", Effort: "low", Strict: true},
	{Provider: ai.Gemini, ID: "gemini-3.5-flash-lite", Effort: "minimal", Strict: true},
	{Provider: ai.Gemini, ID: "gemini-3.1-flash-lite", Effort: "minimal", Strict: true},
}

const (
	patience = 8 * time.Second
	PerTry   = 3500 * time.Millisecond
	// What a question means does not change as the match goes on, only its answer does.
	remember = 7 * 24 * time.Hour
)

// What we say when there is no answer.
const (
	Refusal     = "I can only answer from this match’s data, and that isn’t in it."
	partRefusal = "The rest of your question isn’t in this match’s data."
	noReader    = "I can’t look that up right now. You can still ask for the score, the top scorer, the last wicket or how a player is doing."
)

// Reading is what a question asks for.
type Reading struct {
	Queries []Query `json:"queries"`
	Beyond  bool    `json:"beyond"` // some of it is not in the data
}

// Asker is an AI that answers in JSON: ai.Client in real life.
type Asker interface {
	Ask(ctx context.Context, req ai.Request, into any) error
}

//go:embed read.txt
var rules string

// Desk takes questions. AI is nil if there is none; the most common questions still work.
type Desk struct {
	AI    Asker
	Cache *redis.Client
}

// Reply is the answer to a question, and whether all of it was refused.
type Reply struct {
	Answer  string `json:"answer"`
	Refused bool   `json:"refused"`
}

// Answer answers a question from data.
func (k *Desk) Answer(ctx context.Context, data *Data, question string) Reply {
	reading, ok := k.read(ctx, data.Match, question)
	if !ok {
		return Reply{noReader, true}
	}
	answer := data.Answer(reading.Queries)
	switch {
	case answer == "":
		return Reply{Refusal, true}
	case reading.Beyond:
		answer += " " + partRefusal
	}
	return Reply{answer, false}
}

// read works out what is being asked. ok is false if that takes an AI and none can.
func (k *Desk) read(ctx context.Context, m *cricket.Match, question string) (r Reading, ok bool) {
	if q, plain := common(m, question); plain {
		return Reading{Queries: []Query{q}}, true
	}
	if k.AI == nil {
		return r, false
	}
	ctx, cancel := context.WithTimeout(ctx, patience)
	defer cancel()
	system, schema := instructions(m)
	key := cacheKey(system, question)
	if known, err := k.Cache.Get(ctx, key).Bytes(); err == nil && json.Unmarshal(known, &r) == nil {
		return r, true
	}
	data, _ := json.Marshal(map[string]string{"question": question})
	if err := k.AI.Ask(ctx, ai.Request{Rules: system, Data: string(data), Schema: schema, MaxTokens: 800}, &r); err != nil {
		slog.Warn("question not read", "err", err)
		return Reading{}, false
	}
	r.Queries = r.Queries[:min(3, len(r.Queries))]
	if value, err := json.Marshal(r); err == nil {
		if err := k.Cache.Set(ctx, key, value, remember).Err(); err != nil {
			slog.Warn("question not remembered", "err", err)
		}
	}
	return r, true
}

// instructions are the rules with the names of this match, and a schema that has no room
// for any other name.
func instructions(m *cricket.Match) (system string, schema json.RawMessage) {
	var about strings.Builder
	about.WriteString(rules + "\n# This match\n")
	players, teams := []string{""}, []string{""}
	for _, team := range m.Teams {
		about.WriteString("- Team \"" + team.ID + "\" is " + team.Name + ", in batting order: ")
		var names []string
		for _, p := range team.Players {
			names = append(names, p.Name)
		}
		about.WriteString(strings.Join(names, ", ") + ".\n")
		players, teams = append(players, names...), append(teams, team.ID)
	}
	type object = map[string]any
	schema, _ = json.Marshal(object{
		"type": "object", "required": []string{"queries", "beyond"}, "additionalProperties": false,
		"properties": object{
			"beyond": object{"type": "boolean"},
			"queries": object{"type": "array", "items": object{
				"type": "object", "required": []string{"about", "player", "team", "innings", "number"}, "additionalProperties": false,
				"properties": object{
					"about":   object{"type": "string", "enum": slices.Sorted(maps.Keys(answers))},
					"player":  object{"type": "string", "enum": players},
					"team":    object{"type": "string", "enum": teams},
					"innings": object{"type": "integer"},
					"number":  object{"type": "integer"},
				},
			}},
		},
	})
	return about.String(), schema
}

func cacheKey(system, question string) string {
	sum := sha256.Sum256([]byte(system + "\n" + strings.Join(tokens(question), " ")))
	return "krikbuzz:question:" + hex.EncodeToString(sum[:])
}
