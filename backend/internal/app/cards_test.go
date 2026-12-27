package app

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cards"
)

const cardPath = "/api/matches/demo/card"

// apple is a stand-in for Apple's servers, as strict as the real ones.
type apple struct {
	*httptest.Server
	t   *testing.T
	key *ecdsa.PrivateKey

	mu       sync.Mutex
	channels []string
	sent     []push
	answer   func(w http.ResponseWriter) bool // to misbehave: true if it has answered
}

type push struct {
	Channel, Event, Priority string
	Stale, Dismissal         int64
	Card                     cards.Card
	at                       time.Time
}

func startApple(t *testing.T) *apple {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	a := &apple{t: t, key: key}
	a.Server = httptest.NewServer(http.HandlerFunc(a.serve))
	t.Cleanup(a.Close)
	return a
}

func (a *apple) config(cfg Config) Config {
	der, _ := x509.MarshalPKCS8PrivateKey(a.key)
	cfg.AppleKey = base64.StdEncoding.EncodeToString(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	cfg.AppleKeyID, cfg.AppleTeamID, cfg.appleURL = "ABCDEFGHIJ", "KLMNOPQRST", a.URL
	if cfg.cardsEvery == 0 {
		cfg.cardsEvery = time.Millisecond
	}
	return cfg
}

func (a *apple) serve(w http.ResponseWriter, r *http.Request) {
	refuse := func(status int, reason string) {
		w.WriteHeader(status)
		fmt.Fprintf(w, `{"reason":%q}`, reason)
	}
	a.mu.Lock()
	answer := a.answer
	a.mu.Unlock()
	if answer != nil && answer(w) {
		return
	}
	claims := jwt.MapClaims{}
	token, err := jwt.ParseWithClaims(strings.TrimPrefix(r.Header.Get("Authorization"), "bearer "), claims,
		func(*jwt.Token) (any, error) { return &a.key.PublicKey, nil }, jwt.WithValidMethods([]string{"ES256"}), jwt.WithIssuedAt())
	if err != nil || token.Header["kid"] != "ABCDEFGHIJ" || claims["iss"] != "KLMNOPQRST" || claims["iat"] == nil {
		a.t.Errorf("token: %v %v", claims, err)
		refuse(403, "InvalidProviderToken")
		return
	}
	body, _ := io.ReadAll(r.Body)
	a.mu.Lock()
	defer a.mu.Unlock()
	switch r.Method + " " + r.URL.Path {
	case "POST /1/apps/live.hyperfluid.krikbuzz/channels":
		if string(body) != `{"message-storage-policy":0,"push-type":"LiveActivity"}` {
			a.t.Errorf("a channel with %s", body)
			refuse(400, "BadRequest")
			return
		}
		channel := fmt.Sprintf("channel%d==", len(a.channels)+1)
		a.channels = append(a.channels, channel)
		w.Header().Set("apns-channel-id", channel)
		w.WriteHeader(201)
	case "POST /4/broadcasts/apps/live.hyperfluid.krikbuzz":
		var message struct {
			Aps struct {
				Timestamp int64
				Event     string
				State     json.RawMessage `json:"content-state"`
				Stale     int64           `json:"stale-date"`
				Dismissal int64           `json:"dismissal-date"`
			}
		}
		if err := json.Unmarshal(body, &message); err != nil || len(body) > 4096 {
			a.t.Errorf("%d bytes: %v", len(body), err)
		}
		aps, h := message.Aps, r.Header
		if now := time.Now().Unix(); aps.Timestamp < now-30 || aps.Timestamp > now+1 {
			a.t.Errorf("sent at %d, now it is %d", aps.Timestamp, now)
		}
		if h.Get("apns-push-type") != "liveactivity" || h.Get("apns-expiration") != "0" {
			a.t.Errorf("headers: %v", h)
		}
		p := push{Channel: h.Get("apns-channel-id"), Event: aps.Event, Priority: h.Get("apns-priority"), Stale: aps.Stale, Dismissal: aps.Dismissal, at: time.Now()}
		json.Unmarshal(aps.State, &p.Card)
		if len(a.channels) == 0 || p.Channel != a.channels[len(a.channels)-1] {
			refuse(400, "ChannelNotRegistered")
			return
		}
		a.sent = append(a.sent, p)
	default:
		a.t.Errorf("%s %s", r.Method, r.URL.Path)
		refuse(404, "BadPath")
	}
}

func (a *apple) got() ([]push, int) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]push(nil), a.sent...), len(a.channels)
}

func (a *apple) misbehave(answer func(w http.ResponseWriter) bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.answer = answer
}

type cardAnswer struct {
	Channel *string
	Card    *cards.Card
	Error   string
}

func askCard(t *testing.T, a *running, path string, want int) (c cardAnswer) {
	t.Helper()
	if status := get(t, a, path, &c); status != want {
		t.Fatalf("%s: %d %+v, want %d", path, status, c, want)
	}
	return c
}

func TestIPhonesGetEveryChangeOnce(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	apple := startApple(t)
	db := freshDatabase(t)
	cfg := apple.config(Config{DatabaseURL: db, RedisURL: redis})
	a, b := boot(t, cfg), boot(t, cfg)

	a.reaches(t, 5)
	if sent, channels := apple.got(); len(sent)+channels > 0 {
		t.Fatalf("nobody has a card yet, but Apple got %d messages and %d channels", len(sent), channels)
	}
	// Many fans at once, on both servers, and still one channel for the match.
	var wait sync.WaitGroup
	answers := make([]cardAnswer, 10)
	for i := range answers {
		wait.Go(func() { get(t, []*running{a, b}[i%2], cardPath, &answers[i]) })
	}
	wait.Wait()
	for _, got := range answers {
		if got.Channel == nil || *got.Channel != *answers[0].Channel || got.Card == nil || got.Card.Teams == "" || got.Card.All != 60 && got.Card.All != 120 {
			t.Fatalf("got %+v", got)
		}
	}
	if n := sql(t, db, "select count(*) from cards"); n != 1 {
		t.Errorf("%d channels are kept for one match", n)
	}
	apple.mu.Lock()
	apple.channels = append(apple.channels, *answers[0].Channel) // the one that counts
	apple.mu.Unlock()

	waitFor(t, "30 messages", func() bool { sent, _ := apple.got(); return len(sent) >= 30 })
	sent, _ := apple.got()
	for i, p := range sent {
		if i > 0 {
			last := sent[i-1].Card
			same := last.Title == p.Card.Title && last.Done == p.Card.Done && last.Score == p.Card.Score && len(last.Balls) == len(p.Card.Balls)
			if same || p.Card.Title == last.Title && p.Card.Done < last.Done {
				t.Errorf("message %d is %+v after %+v", i, p.Card, last)
			}
		}
		if now := p.at.Unix(); p.Card.Over != (p.Event == "end") || !p.Card.Over && (p.Stale < now+600 || p.Stale > now+1800) || p.Card.Over && (p.Dismissal < now+1800 || p.Dismissal > now+4*3600) {
			t.Errorf("message %d: %+v", i, p)
		}
		if p.Priority != "5" && p.Priority != "10" {
			t.Errorf("message %d: priority %s", i, p.Priority)
		}
	}
	loud := 0
	for _, p := range sent {
		if p.Priority == "10" {
			loud++
		}
	}
	if loud > 5 {
		t.Errorf("%d of %d messages were loud, and Apple counts those", loud, len(sent))
	}
}

// A match that ends takes the cards with it, and then nothing more is sent.
func TestTheCardEndsWithTheMatch(t *testing.T) {
	t.Parallel()
	apple := startApple(t)
	a, admin := bootWithAdmin(t, apple.config(Config{DatabaseURL: freshDatabase(t), BallInterval: 10 * time.Millisecond, followEvery: 10 * time.Millisecond}))
	id := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"overs": 2, "note": "Gates open at six"})).Settings.ID
	path := "/api/matches/" + id + "/card"
	if c := askCard(t, a, path, 200).Card; c.Words != "Gates open at six" || c.Score != "" || c.Live || c.Over {
		t.Errorf("before the match: %+v", c)
	}
	manage(t, a, 200, "POST", "/matches/"+id+"/phase", admin, fields{"phase": "live"})
	ended := func() (sent []push, ends int) {
		sent, _ = apple.got()
		for _, p := range sent {
			if p.Event == "end" {
				ends++
			}
		}
		return sent, ends
	}
	waitFor(t, "the end", func() bool { _, ends := ended(); return ends > 0 })
	time.Sleep(200 * time.Millisecond)
	sent, ends := ended()
	last := sent[len(sent)-1]
	if ends != 1 || last.Event != "end" || last.Priority != "10" || last.Card.Words != string(a.rooms.Feed(id).State().Result) {
		t.Errorf("%d ends, the last message is %+v", ends, last)
	}
	if first := sent[0].Card; !first.Live || first.Score == "" {
		t.Errorf("the start of the match: %+v", first)
	}
	if c := askCard(t, a, path, 200).Card; !c.Over || c.Live {
		t.Errorf("after the match: %+v", c)
	}
	// Hidden, it is gone.
	manage(t, a, 200, "PATCH", "/matches/"+id, admin, fields{"shown": false})
	askCard(t, a, path, 404)
	askCard(t, a, "/api/matches/nothing/card", 404)
}

func TestALostChannelIsReplaced(t *testing.T) {
	t.Parallel()
	apple := startApple(t)
	db := freshDatabase(t)
	a, admin := bootWithAdmin(t, apple.config(Config{DatabaseURL: db, BallInterval: slow}))
	a.reaches(t, 1)
	first := askCard(t, a, cardPath, 200)
	apple.mu.Lock()
	apple.channels = append(apple.channels, "another") // Apple only knows the last one here
	apple.mu.Unlock()
	a.bowl(t, admin)
	waitFor(t, "the channel to be forgotten", func() bool { return sql(t, db, "select count(*) from cards") == 0 })
	if again := askCard(t, a, cardPath, 200); *again.Channel == *first.Channel {
		t.Errorf("still %s", *again.Channel)
	}
	a.bowl(t, admin)
	waitFor(t, "a message on the new one", func() bool { sent, _ := apple.got(); return len(sent) == 1 })

	// Nobody can still have a card after 8 hours.
	sql(t, db, "update cards set asked = now() - interval '9 hours'")
	a.bowl(t, admin)
	time.Sleep(200 * time.Millisecond)
	if sent, _ := apple.got(); len(sent) != 1 {
		t.Errorf("%d messages for nobody", len(sent)-1)
	}
	askCard(t, a, cardPath, 200)
	a.bowl(t, admin)
	waitFor(t, "messages again", func() bool { sent, _ := apple.got(); return len(sent) == 2 })
}

// Apple may be slow or down. Balls are not.
func TestAppleNeverHoldsUpABall(t *testing.T) {
	t.Parallel()
	apple := startApple(t)
	a := boot(t, apple.config(Config{DatabaseURL: freshDatabase(t)}))
	askCard(t, a, cardPath, 200)
	var tries atomic.Int32
	apple.misbehave(func(w http.ResponseWriter) bool {
		tries.Add(1)
		time.Sleep(time.Second)
		w.WriteHeader(503)
		return true
	})
	f := join(t, a, "")
	f.has(t, 100)
	f.mu.Lock()
	for i, d := range f.delays[5:] {
		if d > 500*time.Millisecond {
			t.Errorf("ball %d took %v", i, d)
		}
	}
	f.mu.Unlock()
	if tries.Load() == 0 {
		t.Error("Apple was never asked, so this proves nothing")
	}
	// It comes back, and the cards are right again.
	apple.misbehave(nil)
	waitFor(t, "messages again", func() bool { sent, _ := apple.got(); return len(sent) > 0 })
}

func TestCardsWithoutApple(t *testing.T) {
	t.Parallel()
	// No key: the phone gets the card, but nothing will keep it up to date.
	a := boot(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	if c := askCard(t, a, cardPath, 200); c.Channel != nil || c.Card == nil || c.Card.Title == "" {
		t.Errorf("got %+v", c)
	}
	// A key that is no key: the matches go on all the same.
	b := boot(t, Config{DatabaseURL: freshDatabase(t), AppleKey: "nonsense", AppleKeyID: "x", AppleTeamID: "y"})
	b.reaches(t, 3)
	if c := askCard(t, b, cardPath, 200); c.Channel != nil {
		t.Errorf("got %+v", c)
	}
	// Apple refuses to make a channel: the phone is told to try later.
	apple := startApple(t)
	apple.misbehave(func(w http.ResponseWriter) bool { w.WriteHeader(500); return true })
	c := boot(t, apple.config(Config{DatabaseURL: freshDatabase(t), BallInterval: slow}))
	if got := askCard(t, c, cardPath, 503); got.Error == "" || strings.Contains(got.Error, "Apple") {
		t.Errorf("got %+v", got)
	}
}
