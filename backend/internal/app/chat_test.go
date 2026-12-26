package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const chatPath = "/api/matches/demo/chat"

// fakeAI stands in for Groq and Gemini. It finds a message abusive if it contains "villain",
// and answers other questions with what write says.
type fakeAI struct {
	*httptest.Server
	mu     sync.Mutex
	bodies []string
	reply  func(w http.ResponseWriter) (handled bool) // to misbehave
	write  func(asked map[string]json.RawMessage) any // for lines, summaries and questions
}

func startAI(t *testing.T) *fakeAI {
	t.Helper()
	f := &fakeAI{}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		f.bodies = append(f.bodies, string(body))
		misbehave, write := f.reply, f.write
		f.mu.Unlock()
		if misbehave != nil && misbehave(w) {
			return
		}
		var req struct {
			Messages []struct{ Role, Content string }
		}
		json.Unmarshal(body, &req)
		var list []struct {
			ID   int
			Text string
		}
		json.Unmarshal([]byte(req.Messages[1].Content), &list)
		abusive := []int{}
		for _, m := range list {
			if strings.Contains(m.Text, "villain") {
				abusive = append(abusive, m.ID)
			}
		}
		var answer []byte
		if asked := map[string]json.RawMessage(nil); json.Unmarshal([]byte(req.Messages[1].Content), &asked) == nil && write != nil {
			answer, _ = json.Marshal(write(asked))
		} else {
			answer, _ = json.Marshal(fields{"abusive": abusive})
		}
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": string(answer)}}}})
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeAI) asked() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.bodies)
}

func (f *fakeAI) from(misbehave func(w http.ResponseWriter) bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reply = misbehave
}

func say(t *testing.T, a *running, token, text string) reply {
	t.Helper()
	return call(t, a, "POST", chatPath, token, fields{"text": text})
}

// heard is every chat message a fan got live, not counting the history.
func (f *fan) heard() []store.ChatMessage {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.chat)
}

func (f *fan) hears(t *testing.T, count int) []store.ChatMessage {
	t.Helper()
	waitFor(t, fmt.Sprintf("a fan to hear %d messages", count), func() bool { return len(f.heard()) >= count })
	return f.heard()
}

func (f *fan) arrived(t *testing.T) {
	t.Helper()
	waitFor(t, "the conversation so far", func() bool { f.mu.Lock(); defer f.mu.Unlock(); return f.history != nil })
}

func TestChat(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db, robot := freshDatabase(t), startAI(t)
	a := boot(t, Config{DatabaseURL: db, RedisURL: redis, BallInterval: slow, GroqKey: "k", aiURL: robot.URL})
	b := boot(t, Config{DatabaseURL: db, RedisURL: redis, BallInterval: slow, GroqKey: "k", aiURL: robot.URL})
	near, far := join(t, a, ""), join(t, b, "")
	near.arrived(t)
	far.arrived(t)
	meera := signUp(t, a, "meera@example.com")

	for _, c := range []struct {
		name, token string
		body        any
		want        int
	}{
		{"signed out", "", fields{"text": "hello"}, 401},
		{"not JSON", meera.Token, "hello", 400},
		{"no text", meera.Token, fields{}, 400},
		{"only spaces", meera.Token, fields{"text": " \n\t "}, 400},
		{"only invisible characters", meera.Token, fields{"text": "\u200b\u202e\u0000"}, 400},
		{"281 characters", meera.Token, fields{"text": strings.Repeat("x", 281)}, 400},
		{"a clear abuse word", meera.Token, fields{"text": "you f.u.c.k.e.r"}, 422},
	} {
		if r := call(t, a, "POST", chatPath, c.token, c.body); r.Status != c.want || r.Error == "" {
			t.Errorf("%s: %d %s, want %d", c.name, r.Status, r.Raw, c.want)
		}
	}
	if n := len(robot.asked()); n != 0 {
		t.Errorf("the AI was asked %d times about messages that needed no AI", n)
	}
	if r := call(t, a, "POST", "/api/matches/nope/chat", meera.Token, fields{"text": "hello"}); r.Status != 404 {
		t.Errorf("unknown match: %d", r.Status)
	}

	// None of those counted towards the limit, so there is still room for all of these.
	if r := say(t, a, meera.Token, "you are a villain"); r.Status != 422 {
		t.Errorf("abuse only the AI understands: %d %s", r.Status, r.Raw)
	}
	began := time.Now()
	sent := say(t, a, meera.Token, "  क्या\nछक्का! 🏏\u202e ")
	if sent.Status != 201 || sent.Message.Text != "क्या छक्का! 🏏" || sent.Message.Name != "Meera" || sent.Message.UserID != meera.User.ID {
		t.Fatalf("a normal message: %d %s", sent.Status, sent.Raw)
	}
	for _, f := range []*fan{near, far} {
		if got := f.hears(t, 1); got[0] != sent.Message {
			t.Errorf("sent %+v but a fan heard %+v", sent.Message, got[0])
		}
	}
	if took := time.Since(began); took > 500*time.Millisecond {
		t.Errorf("a message took %v to reach both servers", took)
	}
	if r := say(t, a, meera.Token, strings.Repeat("क", 280)); r.Status != 201 {
		t.Errorf("280 characters: %d %s", r.Status, r.Raw)
	}
	near.hears(t, 2)

	// Nobody ever sees a blocked message, and neither does the database.
	for _, f := range []*fan{near, far} {
		for _, m := range f.heard() {
			if strings.Contains(m.Text, "villain") {
				t.Error("a blocked message was sent out")
			}
		}
	}
	stored := call(t, b, "GET", chatPath, "", nil).Raw
	if strings.Contains(stored, "villain") || strings.Contains(stored, "@") || strings.Count(stored, `"id"`) != 2 {
		t.Errorf("stored chat: %s", stored)
	}
	// The AI is told what was said, never who said it.
	for _, body := range robot.asked() {
		if strings.Contains(body, "Meera") || strings.Contains(body, "example.com") || strings.Contains(body, meera.User.ID) {
			t.Errorf("the AI was told who wrote it: %s", body)
		}
	}
}

func TestChatRateLimit(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	servers := []*running{}
	for range 2 {
		servers = append(servers, boot(t, Config{DatabaseURL: db, RedisURL: redis, BallInterval: slow, chatWindow: 2 * time.Second}))
	}
	fast, other := signUp(t, servers[0], "fast@example.com").Token, signUp(t, servers[0], "other@example.com").Token

	// All at once, and spread over both servers.
	var all sync.WaitGroup
	var mu sync.Mutex
	got := map[int]int{}
	for i := range 12 {
		all.Go(func() {
			r := say(t, servers[i%2], fast, fmt.Sprintf("message %d", i))
			mu.Lock()
			defer mu.Unlock()
			got[r.Status]++
			if r.Status == 429 && (r.Header.Get("Retry-After") == "" || !strings.Contains(r.Error, "5 messages")) {
				t.Errorf("429 without help: %v %s", r.Header, r.Raw)
			}
		})
	}
	all.Wait()
	if got[201] != 5 || got[429] != 7 {
		t.Errorf("12 messages at once: %v", got)
	}
	if r := say(t, servers[1], other, "hello"); r.Status != 201 {
		t.Errorf("another fan was held back too: %d", r.Status)
	}
	// The window slides: refused messages do not push the next chance further away.
	time.Sleep(2100 * time.Millisecond)
	if r := say(t, servers[0], fast, "back again"); r.Status != 201 {
		t.Errorf("after the wait: %d %s", r.Status, r.Raw)
	}
}

func TestSixthMessageInARow(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	robot := startAI(t)
	robot.from(func(http.ResponseWriter) bool { time.Sleep(300 * time.Millisecond); return false }) // as slow as Groq
	a := boot(t, Config{DatabaseURL: freshDatabase(t), RedisURL: redis, BallInterval: slow, GroqKey: "k", aiURL: robot.URL})
	fan := signUp(t, a, "fan@example.com").Token
	var got []int
	for i := range 6 {
		got = append(got, say(t, a, fan, fmt.Sprintf("message %d", i)).Status)
	}
	if !slices.Equal(got, []int{201, 201, 201, 201, 201, 429}) {
		t.Errorf("6 messages one after another: %v", got)
	}
}

// Whatever the AI does, a normal message gets through within two seconds.
func TestChatWorksWithoutTheAI(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	for name, misbehave := range map[string]func(w http.ResponseWriter) bool{
		"hangs":         func(http.ResponseWriter) bool { time.Sleep(2500 * time.Millisecond); return true },
		"limit used up": func(w http.ResponseWriter) bool { w.Header().Set("Retry-After", "60"); w.WriteHeader(429); return true },
		"wrong key":     func(w http.ResponseWriter) bool { w.WriteHeader(401); return true },
		"broken":        func(w http.ResponseWriter) bool { w.WriteHeader(500); return true },
		"not JSON":      func(w http.ResponseWriter) bool { io.WriteString(w, "<html>"); return true },
		"no answer":     func(w http.ResponseWriter) bool { io.WriteString(w, `{"choices":[]}`); return true },
		"nonsense": func(w http.ResponseWriter) bool {
			io.WriteString(w, `{"choices":[{"message":{"content":"sure!"}}]}`)
			return true
		},
		"wrong numbers": func(w http.ResponseWriter) bool {
			io.WriteString(w, `{"choices":[{"message":{"content":"{\"abusive\":[0,-1,99]}"}}]}`)
			return true
		},
		"wrong shape": func(w http.ResponseWriter) bool {
			io.WriteString(w, `{"choices":[{"message":{"content":"{\"abusive\":\"1\"}"}}]}`)
			return true
		},
		"closes the line": func(w http.ResponseWriter) bool { c, _, _ := w.(http.Hijacker).Hijack(); c.Close(); return true },
	} {
		robot := startAI(t)
		robot.from(misbehave)
		a := boot(t, Config{DatabaseURL: db, RedisURL: redis, BallInterval: slow, GroqKey: "k", aiURL: robot.URL})
		fan := signUp(t, a, strings.ReplaceAll(name, " ", "")+"@example.com").Token
		for i := range 2 {
			began := time.Now()
			if r := say(t, a, fan, fmt.Sprintf("%s, message %d", name, i)); r.Status != 201 {
				t.Errorf("AI %s: %d %s", name, r.Status, r.Raw)
			}
			if took := time.Since(began); took > 2*time.Second {
				t.Errorf("AI %s: message %d took %v", name, i, took)
			}
		}
		if r := say(t, a, fan, "you bastard"); r.Status != 422 {
			t.Errorf("AI %s: the word list did not hold: %d", name, r.Status)
		}
		if n := len(robot.asked()); name == "limit used up" && n != 3 {
			t.Errorf("%d requests to models that had said to wait, want one per model", n)
		}
		a.shut(t)
	}
}

func TestOneRequestChecksManyMessages(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	robot := startAI(t)
	robot.from(func(http.ResponseWriter) bool { time.Sleep(250 * time.Millisecond); return false })
	a := boot(t, Config{DatabaseURL: freshDatabase(t), RedisURL: redis, BallInterval: slow, GroqKey: "k", aiURL: robot.URL})
	var all sync.WaitGroup
	var mu sync.Mutex
	got := map[int]int{}
	var tokens []string
	for i := range 40 {
		tokens = append(tokens, signUp(t, a, fmt.Sprintf("fan%d@example.com", i)).Token)
	}
	for i, token := range tokens {
		all.Go(func() {
			text := fmt.Sprintf("message %d", i)
			if i%4 == 0 {
				text += " from a villain"
			}
			r := say(t, a, token, text)
			if (r.Status == 422) != (i%4 == 0) {
				t.Errorf("%q: %d", text, r.Status)
			}
			mu.Lock()
			defer mu.Unlock()
			got[r.Status]++
		})
	}
	all.Wait()
	if n := len(robot.asked()); got[422] != 10 || got[201] != 30 || n > 6 {
		t.Errorf("40 messages at once: %v, with %d requests", got, n)
	}
	// Known answers are not asked for again, whichever way they are written.
	before := len(robot.asked())
	if r := say(t, a, tokens[1], "MESSAGE  1"); r.Status != 201 {
		t.Errorf("a repeated message: %d", r.Status)
	}
	if r := say(t, a, tokens[1], "Message 4 from a villain"); r.Status != 422 {
		t.Errorf("repeated abuse: %d", r.Status)
	}
	if after := len(robot.asked()); after != before {
		t.Errorf("%d new requests for messages that were known", after-before)
	}
}

// Many fans write at once on two servers. A trigger makes saving take a random time, which
// is when a message could be overtaken by a later one and get lost.
func TestEveryFanGetsEveryMessageOnceAndInOrder(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	servers := []*running{}
	for range 2 {
		servers = append(servers, boot(t, Config{DatabaseURL: db, RedisURL: redis, BallInterval: slow}))
	}
	conn, err := pgx.Connect(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, `
		create function hold() returns trigger language plpgsql as $$
		begin perform pg_sleep(random() * 0.01); return new; end $$;
		create trigger hold after insert on chat_messages for each row execute function hold();`); err != nil {
		t.Fatal(err)
	}
	var fans []*fan
	for i := range 6 {
		fans = append(fans, join(t, servers[i%2], ""))
		fans[i].arrived(t)
	}
	var all sync.WaitGroup
	const writers, each = 24, 5
	for i := range writers {
		token := signUp(t, servers[0], fmt.Sprintf("fan%d@example.com", i)).Token
		all.Go(func() {
			for n := range each {
				if r := say(t, servers[(i+n)%2], token, fmt.Sprintf("%d from %d", n, i)); r.Status != 201 {
					t.Errorf("%d %s", r.Status, r.Raw)
				}
			}
		})
	}
	all.Wait()
	for i, f := range fans {
		got := f.hears(t, writers*each)
		if len(got) != writers*each || !slices.IsSortedFunc(got, func(x, y store.ChatMessage) int { return int(x.ID - y.ID) }) {
			t.Errorf("fan %d got %d messages, want %d in order", i, len(got), writers*each)
		}
		ids := map[int64]bool{}
		for _, m := range got {
			ids[m.ID] = true
		}
		if len(ids) != writers*each {
			t.Errorf("fan %d got only %d different messages", i, len(ids))
		}
	}
	// Someone who arrives now gets the last 50, in order.
	late := join(t, servers[1], "")
	late.arrived(t)
	all50 := fans[0].heard()
	if !slices.Equal(late.history, all50[len(all50)-50:]) {
		t.Errorf("a newcomer got %d messages of history, not the last 50", len(late.history))
	}
}

func TestChatWithoutRedis(t *testing.T) {
	t.Parallel()
	db, robot := freshDatabase(t), startAI(t)
	a := boot(t, Config{DatabaseURL: db, BallInterval: slow, GroqKey: "k", aiURL: robot.URL})
	b := boot(t, Config{DatabaseURL: db, BallInterval: slow})
	far := join(t, b, "")
	far.arrived(t)
	fan := signUp(t, a, "fan@example.com").Token
	if r := say(t, a, fan, "hello from the other side"); r.Status != 201 {
		t.Fatalf("%d %s", r.Status, r.Raw)
	}
	far.hears(t, 1) // found in the database within about a second
	if r := say(t, a, fan, "villain"); r.Status != 422 {
		t.Errorf("the AI is not asked when Redis is down: %d", r.Status)
	}
}
