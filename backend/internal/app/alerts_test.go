package app

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/alerts"
)

const alertsPath = "/api/matches/demo/alerts"

var b64 = base64.RawURLEncoding

func alertKey() string {
	key, _ := ecdh.P256().GenerateKey(rand.Reader)
	return b64.EncodeToString(key.Bytes())
}

// phone is a browser with alerts on, together with the maker's server that takes its messages.
type phone struct {
	*httptest.Server
	key  *ecdh.PrivateKey
	auth []byte
	t    *testing.T

	overs bool // it wants the score after every over too

	mu     sync.Mutex
	got    []alerts.Message
	heads  []http.Header
	answer func(w http.ResponseWriter) // to misbehave
}

func startPhone(t *testing.T) *phone {
	t.Helper()
	p := &phone{t: t, auth: make([]byte, 16)}
	p.key, _ = ecdh.P256().GenerateKey(rand.Reader)
	rand.Read(p.auth)
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		message := p.unlock(body)
		p.mu.Lock()
		p.got, p.heads = append(p.got, message), append(p.heads, r.Header)
		answer := p.answer
		p.mu.Unlock()
		// Apple refuses a topic that is not base64url, and then the phone gets nothing at all.
		// Google does not mind, so "score" worked on Android and never reached an iPhone.
		if topic := r.Header.Get("Topic"); !readable(topic) {
			p.t.Errorf("Apple would refuse the topic %q", topic)
			http.Error(w, `{"reason":"BadWebPushTopic"}`, http.StatusBadRequest)
			return
		}
		if answer != nil {
			answer(w)
			return
		}
		w.WriteHeader(http.StatusCreated)
	}))
	t.Cleanup(p.Close)
	return p
}

// readable says whether Apple accepts this topic (RFC 8030: base64url, 32 characters at most).
func readable(topic string) bool {
	_, err := b64.DecodeString(topic)
	return err == nil && len(topic) <= 32
}

// unlock does what the phone does with a message (RFC 8291 and RFC 8188).
func (p *phone) unlock(body []byte) (m alerts.Message) {
	salt, size := body[:16], int(body[20])
	theirs, locked := body[21:21+size], body[21+size:]
	public, err := ecdh.P256().NewPublicKey(theirs)
	if err != nil {
		p.t.Error("not a key:", err)
		return m
	}
	shared, _ := p.key.ECDH(public)
	secret, _ := hkdf.Key(sha256.New, shared, p.auth, "WebPush: info\x00"+string(p.key.PublicKey().Bytes())+string(theirs), 32)
	key, _ := hkdf.Key(sha256.New, secret, salt, "Content-Encoding: aes128gcm\x00", 16)
	nonce, _ := hkdf.Key(sha256.New, secret, salt, "Content-Encoding: nonce\x00", 12)
	block, _ := aes.NewCipher(key)
	gcm, _ := cipher.NewGCM(block)
	plain, err := gcm.Open(nil, nonce, locked, nil)
	if err != nil {
		p.t.Error("the phone cannot read this:", err)
		return m
	}
	if err := json.Unmarshal([]byte(strings.TrimRight(string(plain), "\x00")[:strings.LastIndex(string(plain), "\x02")]), &m); err != nil {
		p.t.Errorf("%q: %v", plain, err)
	}
	return m
}

func (p *phone) subscription() fields {
	return fields{"endpoint": p.URL + "/push", "expirationTime": nil, "overs": p.overs,
		"keys": fields{"p256dh": b64.EncodeToString(p.key.PublicKey().Bytes()), "auth": b64.EncodeToString(p.auth)}}
}

func (p *phone) alerted() []alerts.Message {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]alerts.Message(nil), p.got...)
}

func (p *phone) on(t *testing.T, a *running, token string) {
	t.Helper()
	if r := call(t, a, "POST", alertsPath, token, p.subscription()); r.Status != 200 {
		t.Fatalf("turning alerts on: %d %s", r.Status, r.Raw)
	}
}

// sql runs one statement on the tables of a test.
func sql(t *testing.T, database, statement string) (count int) {
	t.Helper()
	db, err := pgx.Connect(context.Background(), database)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close(context.Background())
	if strings.HasPrefix(statement, "select") {
		err = db.QueryRow(context.Background(), statement).Scan(&count)
	} else {
		_, err = db.Exec(context.Background(), statement)
	}
	if err != nil {
		t.Fatal(err)
	}
	return count
}

// wicketsAfter are the alerts there should have been, from the balls in the database.
func wicketsAfter(t *testing.T, a *running, seq int) (titles []string) {
	balls := allBalls(t, a)
	runs := map[string]int{}
	for n := 1; n <= len(balls); n++ {
		b := balls[n]
		who := func(name string) string { return fmt.Sprint(b.Loop, b.Innings, name) }
		runs[who(b.Batter)] += b.RunsBat
		if b.Wicket != nil && n > seq {
			titles = append(titles, fmt.Sprintf("Wicket! %s is out for %d", b.Wicket.Player, runs[who(b.Wicket.Player)]))
		}
	}
	return titles
}

func TestEveryWicketIsAlertedOnce(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	cfg := Config{DatabaseURL: freshDatabase(t), RedisURL: redis, AlertKey: alertKey(), AlertContact: "us@example.com", anyService: true}
	a := boot(t, cfg)
	b := boot(t, cfg) // must stay silent
	var key struct{ Key string }
	if get(t, b, alertsPath, &key); key.Key == "" {
		t.Fatal("no key")
	}
	p, token := startPhone(t), signUp(t, a, "meera@example.com").Token
	from := a.state().Seq
	p.on(t, b, token)
	p.on(t, a, token) // opening the app again must not bring every alert twice
	started := a.state().Seq
	waitFor(t, "5 alerts", func() bool { return len(p.alerted()) >= 5 })
	time.Sleep(100 * time.Millisecond)

	got, want := p.alerted(), wicketsAfter(t, a, from)
	if early := len(wicketsAfter(t, a, from)) - len(wicketsAfter(t, a, started)); early > 0 && len(got) < len(want) {
		want = want[early:] // fell while the alerts were being turned on
	}
	for i, m := range got {
		if m.Title != want[i] || !strings.Contains(m.Body, " after ") {
			t.Fatalf("alert %d is %+v, want %q", i, m, want[i])
		}
	}

	head := p.heads[0]
	if head.Get("TTL") != "120" || head.Get("Urgency") != "high" || head.Get("Topic") != "latest-score" {
		t.Errorf("headers: %v", head)
	}
	// Google and the others only accept a message signed with the key the phone was given.
	signed, given, _ := strings.Cut(strings.TrimPrefix(head.Get("Authorization"), "vapid t="), ", k=")
	raw, _ := b64.DecodeString(key.Key)
	public, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), raw)
	if err != nil || given != key.Key {
		t.Fatalf("key %q, published %q: %v", given, key.Key, err)
	}
	claims := jwt.MapClaims{}
	if _, err := jwt.ParseWithClaims(signed, claims, func(*jwt.Token) (any, error) { return public, nil }, jwt.WithValidMethods([]string{"ES256"}), jwt.WithAudience(p.URL)); err != nil {
		t.Errorf("%v: %v", claims, err)
	}
	if claims["sub"] != "mailto:us@example.com" {
		t.Errorf("contact: %v", claims["sub"])
	}

	// Turning them off needs no sign-in, only the address that the phone alone knows.
	if r := call(t, a, "DELETE", alertsPath, "", fields{"endpoint": p.URL + "/push"}); r.Status != 200 {
		t.Fatalf("off: %d %s", r.Status, r.Raw)
	}
	time.Sleep(100 * time.Millisecond)
	atOff := len(p.alerted())
	wickets := len(wicketsAfter(t, a, 0))
	waitFor(t, "two more wickets", func() bool { return len(wicketsAfter(t, a, 0)) >= wickets+2 })
	time.Sleep(100 * time.Millisecond)
	if now := len(p.alerted()); now != atOff {
		t.Errorf("%d alerts after turning them off", now-atOff)
	}
}

// The lock screen shows every over, but only on the phones that asked for it.
func TestTheScoreGoesToPhonesThatWantIt(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t), AlertKey: alertKey(), anyService: true})
	token := signUp(t, a, "meera@example.com").Token
	both, wickets := startPhone(t), startPhone(t)
	both.overs = true
	wickets.on(t, a, token)
	both.on(t, a, token)
	quiet := func(p *phone) (n int) {
		for _, m := range p.alerted() {
			if m.Quiet {
				n++
			}
		}
		return n
	}
	waitFor(t, "4 overs and 2 wickets", func() bool { return quiet(both) >= 4 && len(wickets.alerted()) >= 2 })
	if n := quiet(wickets); n > 0 {
		t.Errorf("%d overs went to a phone that only wants wickets", n)
	}
	last := 0
	for _, m := range both.alerted() {
		b := allBalls(t, a)[m.Seq]
		if m.Seq <= last || m.Quiet == (b.Wicket != nil) || !strings.Contains(m.Title+m.Body, fmt.Sprintf("%d/%d", b.Score.Runs, b.Score.Wickets)) {
			t.Errorf("after %d: %+v", last, m)
		}
		last = m.Seq
	}
	// Changing their mind.
	both.overs = false
	both.on(t, a, token)
	time.Sleep(100 * time.Millisecond)
	before, more := quiet(both), len(both.alerted())
	waitFor(t, "2 more wickets", func() bool { return len(both.alerted()) >= more+2 })
	if n := quiet(both); n != before {
		t.Errorf("%d overs after asking for wickets only", n-before)
	}
}

func TestAlertsThatCannotArrive(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	a := boot(t, Config{DatabaseURL: db, AlertKey: alertKey(), anyService: true})
	token := signUp(t, a, "meera@example.com").Token
	good, gone, busy, away, stuck := startPhone(t), startPhone(t), startPhone(t), startPhone(t), startPhone(t)
	gone.answer = func(w http.ResponseWriter) { w.WriteHeader(http.StatusGone) }
	busy.answer = func(w http.ResponseWriter) { w.WriteHeader(http.StatusTooManyRequests) }
	stuck.answer = func(http.ResponseWriter) { time.Sleep(2 * time.Second) }
	for _, p := range []*phone{good, gone, busy, away, stuck} {
		p.on(t, a, token)
	}
	sql(t, db, `update push_subscriptions set until = now() - interval '1 second' where endpoint = '`+away.URL+`/push'`)

	waitFor(t, "2 alerts", func() bool { return len(good.alerted()) >= 2 && len(busy.alerted()) >= 2 })
	if n := len(gone.alerted()); n != 1 {
		t.Errorf("a phone that is gone was tried %d times", n)
	}
	if n := len(away.alerted()); n > 1 {
		t.Errorf("a fan who has not opened the app for an hour got %d alerts", n)
	}
	if n := sql(t, db, `select count(*) from push_subscriptions`); n != 4 {
		t.Errorf("%d phones are left, want 4", n)
	}
	// Opening the app again brings the alerts back.
	before := len(away.alerted())
	away.on(t, a, token)
	waitFor(t, "alerts to come back", func() bool { return len(away.alerted()) > before })
}

// Google may be slow or down. Balls are not.
func TestAlertsNeverHoldUpABall(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t), AlertKey: alertKey(), anyService: true})
	p := startPhone(t)
	p.overs = true // an over always ends, a wicket may take long
	p.answer = func(http.ResponseWriter) { time.Sleep(time.Second) }
	p.on(t, a, signUp(t, a, "meera@example.com").Token)
	f := join(t, a, "")
	f.has(t, 100)
	f.mu.Lock()
	defer f.mu.Unlock()
	for i, d := range f.delays[5:] {
		if d > 500*time.Millisecond {
			t.Errorf("ball %d took %v", i, d)
		}
	}
	if len(p.alerted()) == 0 {
		t.Error("no alert was sent, so this proves nothing")
	}
}

func TestAlertRequests(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	a, admin := bootWithAdmin(t, Config{DatabaseURL: db, AlertKey: alertKey(), BallInterval: slow})
	p := startPhone(t)
	real := p.subscription()
	real["endpoint"] = "https://fcm.googleapis.com/fcm/send/abc"
	for name, c := range map[string]struct {
		method, path, token string
		body                any
		want                int
	}{
		"signed out":         {"POST", alertsPath, "", real, 401},
		"other match":        {"POST", "/api/matches/nope/alerts", admin, real, 404},
		"other match, key":   {"GET", "/api/matches/nope/alerts", "", nil, 404},
		"other match, off":   {"DELETE", "/api/matches/nope/alerts", "", real, 404},
		"not JSON":           {"POST", alertsPath, admin, "x", 400},
		"empty":              {"POST", alertsPath, admin, fields{}, 400},
		"inside our network": {"POST", alertsPath, admin, p.subscription(), 400},
		"no keys":            {"POST", alertsPath, admin, fields{"endpoint": real["endpoint"]}, 400},
		"fine":               {"POST", alertsPath, admin, real, 200},
		"off, never on":      {"DELETE", alertsPath, "", fields{"endpoint": "https://x"}, 200},
	} {
		if r := call(t, a, c.method, c.path, c.token, c.body); r.Status != c.want || (c.want >= 400) != (r.Error != "") {
			t.Errorf("%s: %d %s", name, r.Status, r.Raw)
		}
	}
	// A fan cannot fill the table: the phones used longest ago make room.
	for i := range 13 {
		real["endpoint"] = fmt.Sprintf("https://web.push.apple.com/%d", i)
		if r := call(t, a, "POST", alertsPath, admin, real); r.Status != 200 {
			t.Fatal(r.Raw)
		}
	}
	if n := sql(t, db, `select count(*) from push_subscriptions where endpoint ~ '/([3-9]|1[0-2])$'`); n != 10 {
		t.Errorf("%d of the last 10 phones are there", n)
	}
	if n := sql(t, db, `select count(*) from push_subscriptions`); n != 10 {
		t.Errorf("%d phones for one fan", n)
	}
}

func TestNoAlertsWithoutAKey(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t)})
	if r := call(t, a, "GET", alertsPath, "", nil); r.Status != 404 {
		t.Errorf("%d %s", r.Status, r.Raw)
	}
	a.reaches(t, 30)
	if _, err := Start(context.Background(), Config{DatabaseURL: freshDatabase(t), RedisURL: noRedis, JWTSecret: testSecret, Addr: "127.0.0.1:0", AlertKey: "nonsense"}); err == nil {
		t.Error("started with a broken key")
	}
}
