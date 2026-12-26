// Package ai asks language models for small JSON answers, over the API that Groq shares
// with most other providers.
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

// GroqURL is where Groq takes questions.
const GroqURL = "https://api.groq.com/openai/v1/chat/completions"

// ErrUnavailable means no model could answer: all are resting, too slow or broken.
var ErrUnavailable = errors.New("no AI model can answer right now")

type Model struct {
	ID     string
	Effort string // how long it thinks first; the names differ per model
	Strict bool   // the model can be held to a JSON schema exactly
}

// Request is one question. Rules are ours; Data is what strangers wrote, and is kept
// apart from the rules so that it is harder to pass off as one.
type Request struct {
	Rules     string
	Data      string
	Schema    json.RawMessage
	MaxTokens int
}

// Client tries its models in order of preference. A model that has used up its free
// limit rests until the provider says it may be asked again.
type Client struct {
	URL    string
	Key    string
	PerTry time.Duration
	Models []Model

	mu      sync.Mutex
	resting map[string]time.Time
}

// Ask puts the answer of the first model that has one in into.
func (c *Client) Ask(ctx context.Context, req Request, into any) error {
	for _, model := range c.Models {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if !c.awake(model) {
			continue
		}
		rest, err := c.try(ctx, model, req, into)
		if err == nil {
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

type message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// try asks one model once. If that fails, rest says how long to leave the model alone.
func (c *Client) try(ctx context.Context, m Model, req Request, into any) (rest time.Duration, err error) {
	ctx, cancel := context.WithTimeout(ctx, c.PerTry)
	defer cancel()
	body, err := json.Marshal(map[string]any{
		"model":                 m.ID,
		"messages":              []message{{"system", req.Rules}, {"user", req.Data}},
		"temperature":           0,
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
	post, err := http.NewRequestWithContext(ctx, http.MethodPost, c.URL, bytes.NewReader(body))
	if err != nil {
		return time.Hour, err
	}
	post.Header.Set("Authorization", "Bearer "+c.Key)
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
		seconds, err := strconv.ParseFloat(res.Header.Get("Retry-After"), 64)
		if err != nil || seconds <= 0 {
			seconds = 30
		}
		return time.Duration(seconds * float64(time.Second)), errors.New("free limit used up")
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
