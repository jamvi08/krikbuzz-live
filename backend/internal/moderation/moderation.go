// Package moderation keeps abuse out of the chat: first a word list, then an AI that
// understands the sentence.
package moderation

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ai"
)

// Models are the ones that did well on testdata/messages.json, best first.
var Models = []ai.Model{
	{Provider: ai.Groq, ID: "openai/gpt-oss-safeguard-20b", Effort: "low"}, // made for this, but allows few questions a minute
	{Provider: ai.Groq, ID: "qwen/qwen3.8-27b", Effort: "none", Strict: true},
	{Provider: ai.Groq, ID: "openai/gpt-oss-20b", Effort: "low", Strict: true},
}

const (
	// patience is how long a message may wait for the AI. After that the word list has
	// the last word, because a chat that hangs is worse than one that misses something.
	patience = 1500 * time.Millisecond
	// PerTry leaves time to ask a second model when the first is stuck.
	PerTry    = time.Second
	batchSize = 20
	remember  = 24 * time.Hour
)

//go:embed policy.txt
var policy string

var schema = json.RawMessage(`{
	"type": "object",
	"properties": {"abusive": {"type": "array", "items": {"type": "integer"}}},
	"required": ["abusive"],
	"additionalProperties": false
}`)

// Asker is an AI that answers in JSON: ai.Client in real life.
type Asker interface {
	Ask(ctx context.Context, req ai.Request, into any) error
}

// Moderator asks the AI about messages. It sends one request at a time, and everything that
// arrives meanwhile goes together in the next, so a busy chat needs few requests.
type Moderator struct {
	ai    Asker
	cache *redis.Client
	queue chan question
}

type question struct {
	ctx    context.Context
	text   string
	answer chan bool // has room for the answer, so nobody waits for a caller who left
}

func New(asker Asker, cache *redis.Client) *Moderator {
	return &Moderator{ai: asker, cache: cache, queue: make(chan question)}
}

// Abusive asks the AI about one message. If there is no answer in time it says no: the
// word list has already looked at it.
func (m *Moderator) Abusive(ctx context.Context, text string) bool {
	ctx, cancel := context.WithTimeout(ctx, patience)
	defer cancel()
	key := cacheKey(text)
	if known, err := m.cache.Get(ctx, key).Result(); err == nil {
		return known == "abusive"
	}
	q := question{ctx, text, make(chan bool, 1)}
	select {
	case m.queue <- q:
	case <-ctx.Done():
		return false
	}
	select {
	case abusive := <-q.answer:
		return abusive
	case <-ctx.Done():
		return false
	}
}

// Run answers questions until ctx ends.
func (m *Moderator) Run(ctx context.Context) {
	for {
		var batch []question
		select {
		case q := <-m.queue:
			batch = append(batch, q)
		case <-ctx.Done():
			return
		}
	collect:
		for len(batch) < batchSize {
			select {
			case q := <-m.queue:
				batch = append(batch, q)
			default:
				break collect
			}
		}
		m.judge(ctx, batch)
	}
}

type numbered struct {
	ID   int    `json:"id"`
	Text string `json:"text"`
}

func (m *Moderator) judge(ctx context.Context, batch []question) {
	// Only the words are sent, never who wrote them.
	list := make([]numbered, len(batch))
	for i, q := range batch {
		list[i] = numbered{i + 1, q.text}
	}
	data, _ := json.Marshal(list)
	var verdict struct{ Abusive []int }
	asked, cancel := context.WithTimeout(ctx, patience)
	defer cancel()
	err := m.ai.Ask(asked, ai.Request{Rules: policy, Data: string(data), Schema: schema, MaxTokens: 300 + 15*len(batch)}, &verdict)

	abusive := make([]bool, len(batch))
	for _, id := range verdict.Abusive {
		if id >= 1 && id <= len(batch) {
			abusive[id-1] = true
		}
	}
	for i, q := range batch {
		q.answer <- err == nil && abusive[i]
	}
	if err != nil {
		return // not an answer worth remembering
	}
	pipe := m.cache.Pipeline()
	for i, q := range batch {
		value := "fine"
		if abusive[i] {
			value = "abusive"
		}
		pipe.Set(ctx, cacheKey(q.text), value, remember)
	}
	if _, err := pipe.Exec(ctx); err != nil && ctx.Err() == nil {
		slog.Warn("moderation answers not remembered", "err", err)
	}
}

// cacheKey is the same for "Six!" and "six!", and changes when the policy does.
func cacheKey(text string) string {
	sum := sha256.Sum256([]byte(policy + "\n" + strings.ToLower(strings.Join(strings.Fields(text), " "))))
	return "krikbuzz:moderation:" + hex.EncodeToString(sum[:])
}
