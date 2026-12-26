// Package ai asks language models for small JSON answers, over the API that Groq and
// Gemini share with most other providers.
package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// the provider
const (
	Groq   = "groq"
	Gemini = "gemini"
)

// Provider is where a model lives, and the key that opens the door.
type Provider struct{ URL, Key string }

// Providers returns the ones we have a key for.
func Providers(groqKey, geminiKey string) map[string]Provider {
	known := map[string]Provider{}
	if groqKey != "" {
		known[Groq] = Provider{"https://api.groq.com/openai/v1/chat/completions", groqKey}
	}
	if geminiKey != "" {
		known[Gemini] = Provider{"https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", geminiKey}
	}
	return known
}

// ErrUnavailable means no model could answer: all are resting, too slow or broken.
var ErrUnavailable = errors.New("no AI model can answer right now")

type Model struct {
	Provider string
	ID       string
	Effort   string // how long it thinks first; the names differ per model
	Strict   bool   // the model can be held to a JSON schema exactly
}

// Request is one question. Rules are ours; Data is what strangers wrote, and is kept
// apart from the rules so that it is harder to pass off as one.
type Request struct {
	Rules     string
	Data      string
	Schema    json.RawMessage
	MaxTokens int
	// Temperature is 0 for the most likely answer; higher gives more varied writing.
	Temperature float64
}

// Client tries its models in order of preference, leaving out those of a provider it does
// not have. A model that has used up its free limit rests until it may be asked again.
type Client struct {
	Providers map[string]Provider
	PerTry    time.Duration
	Models    []Model

	mu      sync.Mutex
	resting map[string]time.Time
	refused map[string]int // times in a row that a model's limit was used up
}

// Ask puts the answer of the first model that has one in into.
func (c *Client) Ask(ctx context.Context, req Request, into any) error {
	for _, model := range c.Models {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if _, known := c.Providers[model.Provider]; !known || !c.awake(model) {
			continue
		}
		rest, err := c.try(ctx, model, req, into)
		if err == nil {
			c.answered(model)
			return nil
		}
		if ctx.Err() == nil {
			slog.Warn("AI model did not answer", "model", model.ID, "err", err, "rests", rest)
		}
		c.rest(model, rest)
	}
	return ErrUnavailable
}

func (c *Client) awake(m Model) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return time.Now().After(c.resting[m.ID])
}

func (c *Client) rest(m Model, d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.resting == nil {
		c.resting = map[string]time.Time{}
	}
	c.resting[m.ID] = time.Now().Add(d)
}

func (c *Client) answered(m Model) {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.refused, m.ID)
}

// limited says how long to leave a model alone when its provider does not: longer each
// time, because it may be the limit for the whole day.
func (c *Client) limited(m Model) time.Duration {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.refused == nil {
		c.refused = map[string]int{}
	}
	c.refused[m.ID]++
	return min(30*time.Second<<min(c.refused[m.ID]-1, 5), 10*time.Minute)
}

type message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// try asks one model once. If that fails, rest says how long to leave the model alone.
func (c *Client) try(ctx context.Context, m Model, req Request, into any) (rest time.Duration, err error) {
	ctx, cancel := context.WithTimeout(ctx, c.PerTry)
	defer cancel()
	provider := c.Providers[m.Provider]
	body, err := json.Marshal(map[string]any{
		"model":                 m.ID,
		"messages":              []message{{"system", req.Rules}, {"user", req.Data}},
		"temperature":           req.Temperature,
		"reasoning_effort":      m.Effort,
		"max_completion_tokens": req.MaxTokens,
		"response_format": map[string]any{
			"type":        "json_schema",
			"json_schema": map[string]any{"name": "answer", "strict": m.Strict, "schema": req.Schema},
		},
	})
	if err != nil {
		return 0, err
	}
	post, err := http.NewRequestWithContext(ctx, http.MethodPost, provider.URL, bytes.NewReader(body))
	if err != nil {
		return time.Hour, err
	}
	post.Header.Set("Authorization", "Bearer "+provider.Key)
	post.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(post)
	if err != nil {
		return 5 * time.Second, err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return 5 * time.Second, err
	}

	switch {
	case res.StatusCode == http.StatusTooManyRequests:
		used := errors.New("free limit used up")
		if seconds, err := strconv.ParseFloat(res.Header.Get("Retry-After"), 64); err == nil && seconds > 0 {
			return time.Duration(seconds * float64(time.Second)), used
		}
		return c.limited(m), used
	case bytes.Contains(data, []byte("API_KEY_INVALID")): // how Gemini turns down a wrong key
		return 10 * time.Minute, errors.New("the key is not valid")
	case res.StatusCode == http.StatusBadRequest:
		return 0, errors.New("refused this question") // its answer did not fit the schema, for one
	case res.StatusCode >= 500:
		return 5 * time.Second, fmt.Errorf("status %d", res.StatusCode)
	case res.StatusCode != http.StatusOK:
		// A wrong key or a model that no longer exists will not fix itself.
		return 10 * time.Minute, fmt.Errorf("status %d", res.StatusCode)
	}
	var reply struct {
		Choices []struct{ Message message }
	}
	if err := json.Unmarshal(data, &reply); err != nil {
		return 0, err
	}
	if len(reply.Choices) == 0 {
		return 0, errors.New("empty answer")
	}
	return 0, json.Unmarshal([]byte(reply.Choices[0].Message.Content), into)
}
