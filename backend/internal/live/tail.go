package live

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const (
	// HistorySize is how much of the conversation someone sees when they arrive.
	HistorySize = 50
	chatKeep    = 200
	// Enough to have the summaries of the last two innings among the lines.
	storyKeep = 300
	tailCheck = time.Second // how often to look for entries that no nudge told us about
)

// Entry is one thing that was added to the match besides a ball, ready to send.
type Entry struct {
	id   int64
	seq  int // the ball it is about, or 0
	kind string
	json []byte
}

// Source reads entries from the database, oldest first: those after an id or, if that is
// negative, the latest.
type Source func(ctx context.Context, after int64, limit int) ([]Entry, error)

// Tail is this server's view of the end of something that only grows: the conversation
// about a match, or what has been written about it.
type Tail struct {
	what        string
	first, keep int // how many entries to read at the start, and to hold
	nudge       chan struct{}

	mu     sync.Mutex
	recent []Entry // nil until it has been read for the first time
	next   chan struct{}
}

func newTail(what string, first, keep int) *Tail {
	return &Tail{what: what, first: first, keep: keep, nudge: make(chan struct{}, 1), next: make(chan struct{})}
}

// Nudge says there is something new in the database. It never waits.
func (t *Tail) Nudge() {
	select {
	case t.nudge <- struct{}{}:
	default: // one is waiting already, and it will find this entry too
	}
}

// Follow reads new entries from the database whenever it is nudged, until ctx ends. A
// nudge can get lost with Redis, so it also looks by itself every second.
func (t *Tail) Follow(ctx context.Context, read Source) {
	check := time.NewTicker(tailCheck)
	defer check.Stop()
	last, limit := int64(-1), t.first
	for {
		entries, err := read(ctx, last, limit)
		switch {
		case ctx.Err() != nil:
			return
		case err != nil:
			slog.Error("not read, trying again", "what", t.what, "err", err)
		case last < 0 || len(entries) > 0:
			t.add(entries)
			full := last >= 0 && len(entries) == limit
			last, limit = max(last, 0), t.keep
			if len(entries) > 0 {
				last = entries[len(entries)-1].id
			}
			if full {
				continue // there may be more
			}
		}
		select {
		case <-t.nudge:
		case <-check.C:
		case <-ctx.Done():
			return
		}
	}
}

func (t *Tail) add(entries []Entry) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.recent = append(t.recent, entries...)
	t.recent = t.recent[max(0, len(t.recent)-t.keep):]
	if t.recent == nil {
		t.recent = []Entry{}
	}
	close(t.next)
	t.next = make(chan struct{})
}

// After returns the entries in memory that follow id, and a channel that closes when there
// are more. They are nil until the database has been read for the first time.
func (t *Tail) After(id int64) (entries []Entry, more <-chan struct{}) {
	t.mu.Lock()
	defer t.mu.Unlock()
	from := len(t.recent)
	for from > 0 && t.recent[from-1].id > id {
		from--
	}
	return t.recent[from:], t.next
}

// bookmark is how far one fan has got in a tail. It starts at -1, before the history.
type bookmark struct {
	tail    *Tail
	at      int64
	history func([]Entry) any
}

// send sends the fan the next thing they have not seen, if there is any: the whole history
// for someone who has just arrived, and otherwise one entry. What is about a ball after seq
// has to wait until they have been sent that ball.
func (b *bookmark) send(conn *websocket.Conn, seq int) (sent bool, more <-chan struct{}, err error) {
	entries, more := b.tail.After(b.at)
	entries = upTo(entries, seq)
	switch {
	case entries == nil || len(entries) == 0 && b.at >= 0:
		return false, more, nil
	case b.at >= 0:
		b.at = entries[0].id
		return true, more, send(conn, entries[0].json)
	}
	b.at = 0
	if len(entries) > 0 {
		b.at = entries[len(entries)-1].id
	}
	return true, more, sendJSON(conn, b.history(entries))
}

func upTo(entries []Entry, seq int) []Entry {
	for i, e := range entries {
		if e.seq > seq {
			return entries[:i]
		}
	}
	return entries
}

func latest(entries []Entry, kind string, limit int) []json.RawMessage {
	list := []json.RawMessage{}
	for _, e := range entries {
		if e.kind == kind {
			list = append(list, e.json)
		}
	}
	return list[max(0, len(list)-limit):]
}

func chatHistory(entries []Entry) any {
	return struct {
		Type     string            `json:"type"`
		Messages []json.RawMessage `json:"messages"`
	}{"chat-history", latest(entries, "", HistorySize)}
}

// StoryHistory is what has been written about the last balls and innings.
type StoryHistory struct {
	Type      string            `json:"type"`
	Lines     []json.RawMessage `json:"lines"`
	Summaries []json.RawMessage `json:"summaries"`
}

func storyHistory(entries []Entry) any {
	return StoryHistory{"commentary-history", latest(entries, store.Commentary, snapshotSize), latest(entries, store.Summary, 2)}
}

// Stories returns what has been written lately about this match.
func (f *Feed) Stories() StoryHistory {
	entries, _ := f.Writing.After(-1)
	return storyHistory(entries).(StoryHistory)
}

// ChatOf reads the conversation about a match.
func ChatOf(db *store.Store, matchID string) Source {
	return func(ctx context.Context, after int64, limit int) (entries []Entry, err error) {
		var messages []store.ChatMessage
		if after < 0 {
			messages, err = db.LatestMessages(ctx, matchID, limit)
		} else {
			messages, err = db.MessagesAfter(ctx, matchID, after, limit)
		}
		for _, m := range messages {
			data, err := json.Marshal(m)
			if err != nil {
				return nil, err
			}
			entries = append(entries, Entry{id: m.ID, json: data})
		}
		return entries, err
	}
}

// StoriesOf reads what was written about a match.
func StoriesOf(db *store.Store, matchID string) Source {
	return func(ctx context.Context, after int64, limit int) (entries []Entry, err error) {
		var stories []store.Story
		if after < 0 {
			stories, err = db.LatestStories(ctx, matchID, limit)
		} else {
			stories, err = db.StoriesAfter(ctx, matchID, after, limit)
		}
		for _, s := range stories {
			entries = append(entries, Entry{s.ID, s.Seq, s.Kind, s.Body})
		}
		return entries, err
	}
}
