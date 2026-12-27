package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

type boardMessage struct{ Leaderboard []store.Standing }

type ownPicks struct {
	Predictions []store.Prediction
	Standing    *store.Standing
}

func decode[T any](data []byte) (v T) {
	json.Unmarshal(data, &v)
	return v
}

const (
	predictions = "/api/matches/demo/predictions"
	leaderboard = "/api/matches/demo/leaderboard"
)

func pick(t *testing.T, a *running, token string, innings, over int, bucket string) reply {
	t.Helper()
	return call(t, a, "POST", predictions, token, fields{"innings": innings, "over": over, "bucket": bucket})
}

// next is the over that can be predicted now.
func (a *running) next() cricket.OverID {
	return a.state().NextOver(a.rooms.Feed("demo").Match())
}

func board(t *testing.T, a *running) []store.Standing {
	t.Helper()
	return decode[boardMessage]([]byte(call(t, a, "GET", leaderboard, "", nil).Raw)).Leaderboard
}

func own(t *testing.T, a *running, token string) ownPicks {
	t.Helper()
	return decode[ownPicks]([]byte(call(t, a, "GET", predictions, token, nil).Raw))
}

// slow is a match in which nothing changes unless a test asks for a ball.
const slow = time.Hour

func (a *running) bowl(t *testing.T, admin string) cricket.Ball {
	t.Helper()
	r := call(t, a, "POST", "/api/matches/demo/simulate", admin, nil)
	if r.Status != 200 {
		t.Fatalf("simulate: %d %s", r.Status, r.Raw)
	}
	return r.Ball
}

func bootWithAdmin(t *testing.T, cfg Config) (a *running, admin string) {
	t.Helper()
	cfg.AdminEmail, cfg.AdminPassword = adminEmail, adminPassword
	a = boot(t, cfg)
	return a, login(t, a, adminEmail, adminPassword).Token
}

func TestPredictionContract(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	a.reaches(t, 1) // over 1 has started
	fan := signUp(t, a, "fan@example.com").Token

	for _, c := range []struct {
		name, token string
		body        any
		want        int
	}{
		{"signed out", "", fields{"innings": 1, "over": 2, "bucket": "0-5"}, 401},
		{"not JSON", fan, "hello", 400},
		{"over as text", fan, `{"innings":1,"over":"two","bucket":"0-5"}`, 400},
		{"unknown bucket", fan, fields{"innings": 1, "over": 2, "bucket": "7-9"}, 400},
		{"no bucket", fan, fields{"innings": 1, "over": 2}, 400},
		{"innings 3", fan, fields{"innings": 3, "over": 2, "bucket": "0-5"}, 400},
		{"no innings", fan, fields{"over": 2, "bucket": "0-5"}, 400},
		{"over 0", fan, fields{"innings": 1, "over": 0, "bucket": "0-5"}, 400},
		{"over 21", fan, fields{"innings": 1, "over": 21, "bucket": "0-5"}, 400},
		{"the over being bowled", fan, fields{"innings": 1, "over": 1, "bucket": "0-5"}, 409},
		{"the next over", fan, fields{"innings": 1, "over": 2, "bucket": "0-5"}, 201},
		{"the same over again", fan, fields{"innings": 1, "over": 2, "bucket": "0-5"}, 409},
		{"changing the pick", fan, fields{"innings": 1, "over": 2, "bucket": "11+"}, 409},
		{"another fan, same over", admin, fields{"innings": 1, "over": 2, "bucket": "11+"}, 201},
		{"two overs ahead", fan, fields{"innings": 1, "over": 3, "bucket": "11+"}, 201},
	} {
		if r := call(t, a, "POST", predictions, c.token, c.body); r.Status != c.want || (c.want != 201) != (r.Error != "") {
			t.Errorf("%s: %d %s, want %d", c.name, r.Status, r.Raw, c.want)
		}
	}
	for _, method := range []string{"GET", "POST"} {
		if r := call(t, a, method, "/api/matches/nope/predictions", fan, nil); r.Status != 404 {
			t.Errorf("%s for an unknown match: %d", method, r.Status)
		}
	}
	if r := call(t, a, "GET", "/api/matches/nope/leaderboard", "", nil); r.Status != 404 {
		t.Errorf("leaderboard of an unknown match: %d", r.Status)
	}
	if r := call(t, a, "GET", predictions, "", nil); r.Status != 401 {
		t.Errorf("own predictions when signed out: %d", r.Status)
	}

	mine := own(t, a, fan)
	if len(mine.Predictions) != 2 || mine.Predictions[1].Bucket != "0-5" || mine.Predictions[1].Points != nil {
		t.Errorf("own predictions: %+v", mine.Predictions)
	}
	if mine.Standing == nil || mine.Standing.Rank != 1 || mine.Standing.Points != 0 {
		t.Errorf("own standing: %+v", mine.Standing)
	}
	// The leaderboard is public, so it must not give away anyone's email.
	if raw := call(t, a, "GET", leaderboard, "", nil).Raw; strings.Contains(raw, "@") || !strings.Contains(raw, "Meera") {
		t.Errorf("leaderboard: %s", raw)
	}
	// A newcomer gets empty lists, not null.
	newcomer := signUp(t, a, "new@example.com").Token
	if raw := call(t, a, "GET", predictions, newcomer, nil).Raw; raw != `{"predictions":[],"standing":null}` {
		t.Errorf("a newcomer's predictions: %s", raw)
	}
}

func TestEmptyLeaderboard(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	if raw := call(t, a, "GET", leaderboard, "", nil).Raw; raw != `{"leaderboard":[]}` {
		t.Errorf("empty leaderboard: %s", raw)
	}
	f := join(t, a, "")
	waitFor(t, "the first leaderboard", func() bool { f.mu.Lock(); defer f.mu.Unlock(); return len(f.boards) == 1 })
	if f.boards[0] == nil {
		t.Error("the live leaderboard is null instead of empty")
	}
}

func TestOnePredictionPerOverEvenAtOnce(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	// Two servers, because a double tap may reach both.
	servers := []*running{boot(t, Config{DatabaseURL: db, BallInterval: slow}), boot(t, Config{DatabaseURL: db, BallInterval: slow})}
	servers[1].reaches(t, 1)
	fan := signUp(t, servers[0], "fan@example.com").Token
	got := map[int]int{}
	var mu sync.Mutex
	var all sync.WaitGroup
	for i := range 20 {
		all.Go(func() {
			r := pick(t, servers[i%2], fan, 1, 2, cricket.Buckets[i%3])
			mu.Lock()
			defer mu.Unlock()
			got[r.Status]++
		})
	}
	all.Wait()
	if got[201] != 1 || got[409] != 19 {
		t.Errorf("20 predictions at once: %v", got)
	}
	if saved := own(t, servers[0], fan).Predictions; len(saved) != 1 {
		t.Errorf("%d were saved", len(saved))
	}
}

// The race that matters: predictions arriving at the very moment an over starts. A
// trigger holds every ball back between being written and being visible, which makes that
// moment 20 times longer than it is in real life.
func TestNoPredictionSlipsInAsAnOverStarts(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := freshDatabase(t)
	boot(t, Config{DatabaseURL: db, BallInterval: slow}).shut(t) // creates the tables
	conn, err := pgx.Connect(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, `
		create table written (seq int, at timestamptz);
		create function hold() returns trigger language plpgsql as $$
		begin
		  insert into written values (new.seq, clock_timestamp());
		  perform pg_sleep(0.02);
		  return new;
		end $$;
		create trigger hold before insert on balls for each row execute function hold();`); err != nil {
		t.Fatal(err)
	}

	a := boot(t, Config{DatabaseURL: db, BallInterval: 5 * time.Millisecond})
	var tokens []string
	for i := range 8 {
		tokens = append(tokens, signUp(t, a, fmt.Sprintf("fan%d@example.com", i)).Token)
	}
	got := map[int]int{}
	var mu sync.Mutex
	var all sync.WaitGroup
	// Five seconds bring hundreds of predictions. A slow machine needs longer for enough of them.
	start := time.Now()
	enough := func() bool {
		mu.Lock()
		defer mu.Unlock()
		return time.Since(start) > 5*time.Second && got[201] >= 150 || time.Since(start) > 30*time.Second
	}
	for i, token := range tokens {
		all.Go(func() {
			for !enough() {
				// Aims at the next over all the time, so some arrive just as it starts.
				over := a.next()
				r := pick(t, a, token, over.Innings, over.Over, cricket.Buckets[i%3])
				mu.Lock()
				got[r.Status]++
				mu.Unlock()
			}
		})
	}
	all.Wait()
	if got[201] < 100 || len(got) != 2 || got[409] == 0 {
		t.Fatalf("this test needs many accepted and refused predictions: %v", got)
	}
	var late, checked int
	if err := conn.QueryRow(ctx, `
		select count(*) filter (where p.created_at > first.at), count(*)
		from predictions p
		join (
		  select loop, innings, over, min(at) as at from balls join written using (seq) group by loop, innings, over
		) as first using (loop, innings, over)`).Scan(&late, &checked); err != nil {
		t.Fatal(err)
	}
	if late > 0 || checked < 100 {
		t.Errorf("%d of %d predictions were saved after their over had started", late, checked)
	}
}

// Fans predict every over of a few fast matches. Then every point is worked out again from
// the balls and compared.
func TestScoring(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	// These three matches have innings that end in overs 15, 18 and 19.
	fixed := rand.New(rand.NewPCG(7, 0)).Float64
	a := boot(t, Config{DatabaseURL: db, BallInterval: 4 * time.Millisecond, rng: fixed})
	var all sync.WaitGroup
	for i, bucket := range cricket.Buckets {
		r := signUp(t, a, fmt.Sprintf("fan%d@example.com", i))
		all.Go(func() {
			for last := (cricket.OverID{}); a.state().Loop < 4; time.Sleep(time.Millisecond) {
				// Two overs ahead as well, so that some are left over when an innings ends early.
				if over := a.next(); over != last {
					pick(t, a, r.Token, over.Innings, over.Over, bucket)
					pick(t, a, r.Token, over.Innings, min(20, over.Over+1), bucket)
					last = over
				}
			}
		})
	}

	all.Wait()
	a.shut(t)

	ctx := context.Background()
	conn, err := pgx.Connect(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	overs := map[cricket.OverID]int{} // runs
	var id cricket.OverID
	var brought int
	rows, _ := conn.Query(ctx, `select loop, innings, over, sum(runs)::int from balls group by 1, 2, 3`)
	if _, err := pgx.ForEachRow(rows, []any{&id.Loop, &id.Innings, &id.Over, &brought}, func() error {
		overs[id] = brought
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	now := a.state()

	seen := map[string]int{}
	totals := map[string]int{}
	var user, bucket string
	var runs, points *int
	rows, _ = conn.Query(ctx, `select loop, innings, over, user_id::text, bucket, runs, points from predictions`)
	if _, err := pgx.ForEachRow(rows, []any{&id.Loop, &id.Innings, &id.Over, &user, &bucket, &runs, &points}, func() error {
		brought, bowled := overs[id]
		current := cricket.OverID{Loop: now.Loop, Innings: now.Current().Number, Over: now.Current().Over.Number}
		waiting := id.Compare(current) > 0 && !(id.Loop == now.Loop && id.Innings == current.Innings && now.Current().Done)
		if id == current && !now.OverEnded() {
			waiting = true
		}
		switch {
		case waiting:
			seen["waiting"]++
			if points != nil || runs != nil {
				t.Errorf("%+v was scored before it ended", id)
			}
		case !bowled:
			seen["never bowled"]++
			if points == nil || *points != 0 || runs != nil {
				t.Errorf("%+v was never bowled but has points %v, runs %v", id, points, runs)
			}
		default:
			// Worked out here in a different way from the server.
			want := 0
			right := cricket.Buckets[min(2, max(0, brought-1)/5)]
			switch {
			case bucket == right:
				want = 10
			case bucket == "6-10" || right == "6-10":
				want = 3
			}
			seen[fmt.Sprint(want)]++
			if points == nil || runs == nil || *points != want || *runs != brought {
				t.Fatalf("%+v brought %d runs, picked %s: got points %v, runs %v", id, brought, bucket, points, runs)
			}
			totals[user] += want
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"0", "3", "10", "never bowled"} {
		if seen[kind] == 0 {
			t.Errorf("no prediction ended as %q, so this test missed that case: %v", kind, seen)
		}
	}

	saved, err := store.Open(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer saved.Close()
	table, err := saved.Standings(ctx, "demo", 100)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]int{}
	for i, line := range table {
		got[line.UserID] = line.Points
		if i > 0 && line.Points > table[i-1].Points {
			t.Errorf("the leaderboard is out of order: %+v", table)
		}
		if mine, err := saved.StandingOf(ctx, "demo", line.UserID); err != nil || mine == nil || *mine != line {
			t.Errorf("the fan sees %+v but the leaderboard says %+v (%v)", mine, line, err)
		}
	}
	if !maps.Equal(got, totals) {
		t.Errorf("leaderboard %v, but the points add up to %v", got, totals)
	}
}

// A server whose scoreboard is a moment behind can ask to save a prediction for an innings
// that has just ended early. No ball will ever score it, so the database must refuse it.
func TestNoPredictionForAnInningsThatIsOver(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	fixed := rand.New(rand.NewPCG(7, 0)).Float64
	a, admin := bootWithAdmin(t, Config{DatabaseURL: db, BallInterval: slow, rng: fixed})
	a.reaches(t, 1)
	fan := signUp(t, a, "fan@example.com").User.ID
	for !a.state().Current().Done || a.state().LastOver().Over == a.rooms.Feed("demo").Match().Overs {
		a.bowl(t, admin)
	}
	last := a.state().LastOver()

	ctx := context.Background()
	saved, err := store.Open(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer saved.Close()
	never := last
	never.Over++
	if err := saved.AddPrediction(ctx, "demo", fan, never, "0-5"); !errors.Is(err, store.ErrOverStarted) {
		t.Errorf("%+v will never be bowled, but predicting it gives %v", never, err)
	}
	if err := saved.AddPrediction(ctx, "demo", fan, a.next(), "0-5"); err != nil {
		t.Errorf("the next innings should be open: %v", err)
	}
}

func TestLiveLeaderboard(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	a, admin := bootWithAdmin(t, Config{DatabaseURL: db, RedisURL: redis, BallInterval: slow})
	a.reaches(t, 1)
	// Balls reach b through Redis only.
	b := boot(t, Config{DatabaseURL: db, RedisURL: redis, BallInterval: slow, followEvery: time.Hour})
	watchers := []*fan{join(t, a, ""), join(t, b, "")}

	fans := map[string]string{}
	for i, bucket := range cricket.Buckets {
		r := signUp(t, a, fmt.Sprintf("fan%d@example.com", i))
		fans[r.User.ID] = bucket
		if got := pick(t, a, r.Token, 1, 2, bucket); got.Status != 201 {
			t.Fatal(got.Raw)
		}
	}
	for !(a.state().OverEnded() && a.state().Current().Over.Number == 2) {
		a.bowl(t, admin)
	}
	// Seeing the ball is enough: the points are there at once, without waiting.
	first := board(t, a)
	runs := a.state().Current().OverRuns[1]
	if len(first) != 3 || first[0].Points != 10 || first[0].Rank != 1 {
		t.Fatalf("after an over of %d runs: %+v", runs, first)
	}
	for _, line := range first {
		if want := cricket.BucketPoints(runs)[slices.Index(cricket.Buckets, fans[line.UserID])]; line.Points != want {
			t.Errorf("picked %s, over of %d runs: %d points, want %d", fans[line.UserID], runs, line.Points, want)
		}
	}
	for i, w := range watchers {
		waitFor(t, fmt.Sprintf("the new leaderboard on server %d", i+1), func() bool {
			w.mu.Lock()
			defer w.mu.Unlock()
			return len(w.boards) > 0 && slices.Equal(w.boards[len(w.boards)-1], first)
		})
	}
	// Someone who arrives between overs gets the leaderboard straight away.
	late := joinAt(t, b, b.state().Seq)
	waitFor(t, "a returning fan's leaderboard", func() bool {
		late.mu.Lock()
		defer late.mu.Unlock()
		return len(late.boards) == 1 && slices.Equal(late.boards[0], first)
	})
}

func TestTiesShareARank(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	a.reaches(t, 1)
	for i, bucket := range []string{"0-5", "0-5", "6-10", "6-10", "11+", "11+"} {
		pick(t, a, signUp(t, a, fmt.Sprintf("fan%d@example.com", i)).Token, 1, 2, bucket)
	}
	for !(a.state().OverEnded() && a.state().Current().Over.Number == 2) {
		a.bowl(t, admin)
	}
	for _, line := range board(t, a) {
		better := 0
		for _, other := range board(t, a) {
			if other.Points > line.Points {
				better++
			}
		}
		if line.Rank != better+1 {
			t.Errorf("%d points is rank %d but %d fans have more", line.Points, line.Rank, better)
		}
	}
}
