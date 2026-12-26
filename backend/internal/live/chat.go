package live

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const (
	// HistorySize is how much of the conversation someone sees when they arrive.
	HistorySize = 50
	chatKeep    = 200
	chatCheck   = time.Second // how often to look for messages that no nudge told us about
)

// ChatHistory is where messages are read from: Postgres in real life.
type ChatHistory interface {
	LatestMessages(ctx context.Context, matchID string, limit int) ([]store.ChatMessage, error)
	MessagesAfter(ctx context.Context, matchID string, id int64, limit int) ([]store.ChatMessage, error)
}

type said struct {
	id   int64
	json []byte
}

// Chat is this server's view of the end of a match's conversation.
type Chat struct {
	nudge chan struct{}

	mu     sync.Mutex
	recent []said // nil until it has been read for the first time
	next   chan struct{}
}

func newChat() *Chat { return &Chat{nudge: make(chan struct{}, 1), next: make(chan struct{})} }

// Nudge says there is something new in the database. It never waits.
func (c *Chat) Nudge() {
	select {
	case c.nudge <- struct{}{}:
	default: // one is waiting already, and it will find this message too
	}
}

// Follow reads new messages from the database whenever it is nudged, until ctx ends. A
// nudge can get lost with Redis, so it also looks by itself every second.
func (c *Chat) Follow(ctx context.Context, matchID string, history ChatHistory) {
	check := time.NewTicker(chatCheck)
	defer check.Stop()
	last, loaded := int64(0), false
	for {
		var messages []store.ChatMessage
		var err error
		if loaded {
			messages, err = history.MessagesAfter(ctx, matchID, last, chatKeep)
		} else {
			messages, err = history.LatestMessages(ctx, matchID, HistorySize)
		}
		switch {
		case ctx.Err() != nil:
			return
		case err != nil:
			slog.Error("chat not read, trying again", "match", matchID, "err", err)
		case !loaded || len(messages) > 0:
			loaded = true
			c.add(messages)
			if len(messages) > 0 {
				last = messages[len(messages)-1].ID
			}
			if len(messages) == chatKeep {
				continue // there may be more
			}
		}
		select {
		case <-c.nudge:
		case <-check.C:
		case <-ctx.Done():
			return
		}
	}
}

func (c *Chat) add(messages []store.ChatMessage) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.recent == nil {
		c.recent = []said{}
	}
	for _, m := range messages {
		data, err := json.Marshal(m)
		if err != nil {
			slog.Error("chat message not sent", "id", m.ID, "err", err)
			continue
		}
		c.recent = append(c.recent, said{m.ID, data})
	}
	c.recent = c.recent[max(0, len(c.recent)-chatKeep):]
	close(c.next)
	c.next = make(chan struct{})
}

// After returns the messages in memory that follow id, and a channel that closes when
// there are more. They are nil until the conversation has been read for the first time.
func (c *Chat) After(id int64) (messages []said, more <-chan struct{}) {
	c.mu.Lock()
	defer c.mu.Unlock()
	from := len(c.recent)
	for from > 0 && c.recent[from-1].id > id {
		from--
	}
	return c.recent[from:], c.next
}

type chatHistory struct {
	Type     string            `json:"type"`
	Messages []json.RawMessage `json:"messages"`
}

func newChatHistory(messages []said) chatHistory {
	h := chatHistory{"chat-history", []json.RawMessage{}}
	for _, m := range messages[max(0, len(messages)-HistorySize):] {
		h.Messages = append(h.Messages, m.json)
	}
	return h
}
