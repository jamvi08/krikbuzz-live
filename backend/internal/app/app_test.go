package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
	"github.com/jamvi08/krikbuzz-live/backend/internal/story"
)

// These tests run the whole server against a real Postgres and a real Redis.

const ballEvery = 40 * time.Millisecond

func testDatabase() string {
	if url := os.Getenv("TEST_DATABASE_URL"); url != "" {
		return url
	}
	return "postgres://localhost:5432/krikbuzz_test"
}

// freshDatabase gives a test its own empty corner of the test database.
func freshDatabase(t *testing.T) string {
	t.Helper()
	ctx := context.Background()
	db, err := pgx.Connect(ctx, testDatabase())
	if err != nil {
		t.Fatalf("tests need Postgres (npm run setup creates the database): %v", err)
	}
	defer db.Close(ctx)
	schema := fmt.Sprintf("test_%x", rand.Uint64())
	if _, err := db.Exec(ctx, "create schema "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		db, err := pgx.Connect(ctx, testDatabase())
		if err != nil {
			t.Error(err)
			return
		}
		defer db.Close(ctx)
		if _, err := db.Exec(ctx, "drop schema "+schema+" cascade"); err != nil {
			t.Error(err)
		}
	})
	u, err := url.Parse(testDatabase())
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	return u.String()
}

// startRedis runs a private Redis and returns its URL and a way to stop it early.
func startRedis(t *testing.T) (address string, stop func()) {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := l.Addr().String()
	l.Close()
	_, port, _ := net.SplitHostPort(addr)
	cmd := exec.Command("redis-server", "--port", port, "--bind", "127.0.0.1", "--save", "", "--dir", t.TempDir())
	if err := cmd.Start(); err != nil {
		t.Fatalf("tests need redis-server: %v", err)
	}
	stop = sync.OnceFunc(func() {
		cmd.Process.Kill()
		cmd.Wait()
	})
	t.Cleanup(stop)
	waitFor(t, "Redis to start", func() bool {
		conn, err := net.Dial("tcp", addr)
		if err != nil {
			return false
		}
		conn.Close()
		return true
	})
	return "redis://" + addr, stop
}

// noRedis is an address where nothing listens.
const noRedis = "redis://127.0.0.1:1"

func boot(t *testing.T, cfg Config) *running {
	t.Helper()
	cfg.Addr = "127.0.0.1:0"
	if cfg.BallInterval == 0 {
		cfg.BallInterval = ballEvery
	}
	if cfg.RedisURL == "" {
		cfg.RedisURL = noRedis
	}
	if cfg.JWTSecret == "" {
		cfg.JWTSecret = testSecret
	}
	cfg.DatabaseURL += "&pool_max_conns=4" // many servers share one Postgres here
	cfg.bcryptCost = bcrypt.MinCost        // real strength would make the tests crawl
	a, err := Start(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	server := &running{App: a}
	t.Cleanup(func() { server.shut(t) })
	return server
}

// running is a server that is closed once: by the test, or at its end.
type running struct {
	*App
	once sync.Once
}

func (a *running) shut(t *testing.T) {
	t.Helper()
	a.once.Do(func() {
		if err := a.Close(); err != nil {
			t.Error("closing:", err)
		}
	})
}

func (a *running) state() *cricket.State { return a.rooms.Feed("demo").State() }

func (a *running) reaches(t *testing.T, seq int) {
	t.Helper()
	waitFor(t, fmt.Sprintf("ball %d", seq), func() bool { return a.state().Seq >= seq })
}

func waitFor(t *testing.T, what string, done func() bool) {
	t.Helper()
	for deadline := time.Now().Add(30 * time.Second); !done(); time.Sleep(2 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("gave up waiting for %s", what)
		}
	}
}

// fan records everything a WebSocket client is sent.
type fan struct {
	conn *websocket.Conn

	mu      sync.Mutex
	seqs    []int
	kinds   []string
	delays  []time.Duration
	boards  [][]store.Standing
	chat    []store.ChatMessage
	history []store.ChatMessage // nil until it has come
	told    *struct {           // what had been written before this fan came
		Lines     []story.Line
		Summaries []story.Summary
	}
	lines     []story.Line // and what came live
	summaries []story.Summary
	waits     []time.Duration // from a ball to its line, for lines from the collection
	early     []int           // balls whose line came before they did
	came      time.Time       // when the last ball did
	closed    websocket.StatusCode
}

func join(t *testing.T, a *running, query string) *fan {
	t.Helper()
	conn, _, err := websocket.Dial(context.Background(), "ws://"+a.Addr+"/ws?matchId=demo"+query, nil)
	if err != nil {
		t.Fatal(err)
	}
	conn.SetReadLimit(1 << 20)
	f := &fan{conn: conn}
	t.Cleanup(func() { conn.CloseNow() })
	go func() {
		for {
			_, data, err := conn.Read(context.Background())
			f.mu.Lock()
			if err != nil {
				f.closed = websocket.CloseStatus(err)
				f.mu.Unlock()
				return
			}
			var b cricket.Ball
			json.Unmarshal(data, &b)
			switch b.Type {
			case "leaderboard":
				f.boards = append(f.boards, decode[boardMessage](data).Leaderboard)
			case "chat":
				f.chat = append(f.chat, decode[store.ChatMessage](data))
			case "chat-history":
				f.history = decode[struct{ Messages []store.ChatMessage }](data).Messages
			case "commentary-history":
				json.Unmarshal(data, &f.told)
			case "commentary":
				line := decode[story.Line](data)
				f.lines = append(f.lines, line)
				if len(f.seqs) > 0 && f.seqs[len(f.seqs)-1] == line.Seq && !line.Live {
					f.waits = append(f.waits, time.Since(f.came))
				}
				if len(f.seqs) > 0 && f.seqs[len(f.seqs)-1] < b.Seq {
					f.early = append(f.early, b.Seq)
				}
			case "summary":
				f.summaries = append(f.summaries, decode[story.Summary](data))
			}
			f.kinds = append(f.kinds, b.Type)
			if b.Type == "ball" {
				bowled, _ := time.Parse(time.RFC3339, b.TS)
				f.seqs, f.came = append(f.seqs, b.Seq), time.Now()
				f.delays = append(f.delays, time.Since(bowled))
			}
			f.mu.Unlock()
		}
	}()
	return f
}

func joinAt(t *testing.T, a *running, since int) *fan {
	return join(t, a, fmt.Sprintf("&since=%d", since))
}

func (f *fan) got() []int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.seqs)
}

func (f *fan) has(t *testing.T, count int) {
	t.Helper()
	waitFor(t, fmt.Sprintf("a fan to get %d balls", count), func() bool { return len(f.got()) >= count })
}

// inOrder checks that seqs is after+1, after+2, ... with nothing missing or repeated.
func inOrder(t *testing.T, who string, seqs []int, after int) {
	t.Helper()
	for i, seq := range seqs {
		if seq != after+1+i {
			t.Fatalf("%s: item %d is ball %d, want %d (got %v)", who, i, seq, after+1+i, seqs)
		}
	}
}

func get(t *testing.T, a *running, path string, into any) int {
	t.Helper()
	res, err := http.Get("http://" + a.Addr + path)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, into); err != nil {
		t.Fatalf("%s answered %q: %v", path, data, err)
	}
	return res.StatusCode
}

type ballList struct{ Balls []cricket.Ball }

func (l ballList) seqs() (seqs []int) {
	for _, b := range l.Balls {
		seqs = append(seqs, b.Seq)
	}
	return seqs
}

func TestContract(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t)})
	a.reaches(t, 20)

	var health map[string]any
	if status := get(t, a, "/api/health", &health); status != 200 || !reflect.DeepEqual(health, map[string]any{"status": "ok"}) {
		t.Errorf("health: %d %v", status, health)
	}
	var list struct {
		Matches []struct {
			ID      string
			LastSeq int
		}
	}
	if get(t, a, "/api/matches", &list); len(list.Matches) != 1 || list.Matches[0].ID != "demo" || list.Matches[0].LastSeq < 20 {
		t.Errorf("matches: %+v", list)
	}

	var balls ballList
	get(t, a, "/api/matches/demo/balls?since=12", &balls)
	inOrder(t, "since=12", balls.seqs(), 12)
	if len(balls.Balls) < 8 || balls.Balls[0].Type != "ball" {
		t.Errorf("since=12 gave %d balls", len(balls.Balls))
	}
	get(t, a, "/api/matches/demo/balls", &balls)
	inOrder(t, "no since", balls.seqs(), 0)

	var raw map[string]json.RawMessage
	if get(t, a, "/api/matches/demo/balls?since=99999999", &raw); string(raw["balls"]) != "[]" {
		t.Errorf("a future since gave %s", raw["balls"])
	}

	var problem struct{ Error string }
	for path, want := range map[string]int{
		"/api/matches/nope/balls": 404, "/api/nothing": 404, "/ws?matchId=nope": 404,
		"/api/matches/demo/balls?since=abc": 400, "/api/matches/demo/balls?since=-1": 400,
		"/api/matches/demo/balls?since=1.5": 400, "/api/matches/demo/balls?since=1%3Bdrop+table+balls": 400,
		"/ws?matchId=demo&since=abc": 400,
	} {
		problem.Error = ""
		if status := get(t, a, path, &problem); status != want || problem.Error == "" {
			t.Errorf("%s: %d %q, want %d", path, status, problem.Error, want)
		}
	}
}

func TestEveryBallReaches50FansWithinASecond(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t)})
	a.reaches(t, 5)
	from := a.state().Seq
	fans := make([]*fan, 50)
	for i := range fans {
		fans[i] = joinAt(t, a, from)
	}
	for i, f := range fans {
		f.has(t, 40)
		inOrder(t, fmt.Sprintf("fan %d", i), f.got(), from)
		f.mu.Lock()
		if worst := slices.Max(f.delays[len(f.delays)-30:]); worst > time.Second {
			t.Errorf("fan %d waited %v", i, worst)
		}
		f.mu.Unlock()
	}
}

func TestReturningFanGetsMissedBallsInOrder(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t)})
	first := joinAt(t, a, 0)
	first.has(t, 15)
	first.conn.CloseNow()
	seen := first.got()
	last := seen[len(seen)-1]
	a.reaches(t, last+10)

	back := joinAt(t, a, last)
	back.has(t, 20)
	inOrder(t, "returning fan", back.got(), last)
	back.mu.Lock()
	defer back.mu.Unlock()
	if ready := slices.Index(back.kinds, "ready"); ready < 10 {
		t.Errorf("told it was live after %d messages, before the missed balls were in: %v", ready, back.kinds)
	}
}

func TestNewFanGetsTheScoreboardFirst(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t)})
	a.reaches(t, 5)
	for _, query := range []string{"", "&since=99999999"} {
		f := join(t, a, query)
		f.has(t, 3)
		inOrder(t, "new fan", f.got(), f.got()[0]-1)
		f.mu.Lock()
		// Balls and lines can come between any of these, because balls always go first.
		once := slices.DeleteFunc(slices.Clone(f.kinds), func(kind string) bool { return kind == "ball" || kind == "commentary" })
		if f.kinds[0] != "snapshot" || !slices.Equal(once, []string{"snapshot", "status", "ready", "leaderboard", "fives", "commentary-history", "chat-history"}) {
			t.Errorf("new fan with %q was sent %v", query, f.kinds)
		}
		f.mu.Unlock()
	}
}

// slowHistory answers late, so that several balls are bowled during every replay.
type slowHistory struct{ live.History }

func (s slowHistory) BallsSince(ctx context.Context, id string, seq int) ([]cricket.Ball, error) {
	balls, err := s.History.BallsSince(ctx, id, seq)
	time.Sleep(50 * time.Millisecond)
	return balls, err
}

func TestBallsBowledDuringAReplayAreNotLost(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{
		DatabaseURL: freshDatabase(t), BallInterval: 10 * time.Millisecond, keep: 20,
		history: func(h live.History) live.History { return slowHistory{h} },
	})
	a.reaches(t, 60)
	type returning struct {
		*fan
		since int
	}
	var fans []returning
	for i := range 20 {
		since := a.state().Seq - 30 - i // always further back than memory goes
		fans = append(fans, returning{joinAt(t, a, since), since})
		time.Sleep(7 * time.Millisecond)
	}
	for i, f := range fans {
		f.has(t, 80)
		inOrder(t, fmt.Sprintf("fan %d", i), f.got(), f.since)
	}
}

func TestRestartCarriesOn(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	one := boot(t, Config{DatabaseURL: db})
	watching := joinAt(t, one, 0)
	one.reaches(t, 30)
	one.shut(t)
	before := one.state()
	waitFor(t, "the fan to be told", func() bool {
		watching.mu.Lock()
		defer watching.mu.Unlock()
		return watching.closed == websocket.StatusServiceRestart
	})

	two := boot(t, Config{DatabaseURL: db, BallInterval: time.Hour})
	two.reaches(t, before.Seq+1) // the first ball comes at once, then an hour's wait
	f := joinAt(t, two, before.Seq-5)
	f.has(t, 6)
	inOrder(t, "fan across a restart", f.got(), before.Seq-5)

	// Take the new ball away again: what is left must be exactly the old scoreboard.
	var balls ballList
	get(t, two, "/api/matches/demo/balls", &balls)
	state := cricket.NewLoop(cricket.DemoMatch(), 1, 0)
	for _, b := range balls.Balls[:before.Seq] {
		next, err := cricket.Apply(cricket.DemoMatch(), state, b)
		if err != nil {
			t.Fatal(err)
		}
		state = next
	}
	if !reflect.DeepEqual(state, before) {
		t.Errorf("scoreboard changed across the restart:\n%+v\n%+v", before, state)
	}
}

func TestTwoServers(t *testing.T) {
	t.Parallel()
	redis, stopRedis := startRedis(t)
	db := freshDatabase(t)
	a := boot(t, Config{DatabaseURL: db, RedisURL: redis})
	a.reaches(t, 5)
	// b checks the database so rarely that balls can only reach it through Redis.
	b := boot(t, Config{DatabaseURL: db, RedisURL: redis, followEvery: 3 * time.Second})

	from := b.state().Seq
	f := joinAt(t, b, from)
	f.has(t, 40)
	f.mu.Lock()
	if worst := slices.Max(f.delays[10:]); worst > 500*time.Millisecond {
		t.Errorf("a ball took %v to cross from one server to the other", worst)
	}
	f.mu.Unlock()

	// Redis dies: the match goes on, and b still finds every ball in Postgres.
	stopRedis()
	atStop := a.state().Seq
	a.reaches(t, atStop+20)
	b.reaches(t, atStop+20)

	// The bowling server goes away: b takes over with no gap and no repeat.
	a.shut(t)
	last := a.state().Seq
	b.reaches(t, last+20)
	f.has(t, last+20-from)
	inOrder(t, "fan on the second server", f.got(), from)
}

func TestOnlyOneServerBowls(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	servers := make([]*running, 3)
	for i := range servers {
		servers[i] = boot(t, Config{DatabaseURL: db, BallInterval: 300 * time.Millisecond, followEvery: 10 * time.Millisecond})
	}
	servers[0].reaches(t, 2)
	from, began := servers[0].state().Seq, time.Now()
	servers[0].reaches(t, from+10)
	// Servers bowling over each other would get there much sooner.
	if took := time.Since(began); took < 2700*time.Millisecond {
		t.Errorf("10 balls took %v, but one bowler needs 3s", took)
	}
	conn, err := pgx.Connect(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(context.Background())
	var count, highest int
	if err := conn.QueryRow(context.Background(), `select count(*), max(seq) from balls`).Scan(&count, &highest); err != nil {
		t.Fatal(err)
	}
	if count != highest {
		t.Errorf("%d balls stored but the last is number %d", count, highest)
	}
}

func TestAHangingRedisDoesNotSlowTheMatch(t *testing.T) {
	t.Parallel()
	// It accepts connections and then never says a word.
	silent, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer silent.Close()
	a := boot(t, Config{DatabaseURL: freshDatabase(t), RedisURL: "redis://" + silent.Addr().String()})
	a.reaches(t, 5)
	from, began := a.state().Seq, time.Now()
	a.reaches(t, from+50)
	// Redis gives up after half a second, so waiting for it once a ball would
	// take over 20s. The timetable says 2s; a slow machine may need a bit more.
	if took := time.Since(began); took > 10*time.Second {
		t.Errorf("50 balls took %v, the timetable says %v", took, 50*ballEvery)
	}
}

func TestMain(m *testing.M) {
	if !strings.Contains(testDatabase(), "test") {
		fmt.Println("TEST_DATABASE_URL must point at a database with 'test' in its name")
		os.Exit(1)
	}
	os.Exit(m.Run())
}
