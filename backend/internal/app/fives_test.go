package app

import (
	"context"
	"fmt"
	"math/rand/v2"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

type fiveView struct {
	Loop, Innings, Over int
	cricket.Five
	Rival               cricket.Five
	Points, RivalPoints float64
	Base                map[string]int
	Rank, Of            int
}

type fiveTable struct {
	Type  string
	Loop  int
	Count int
	Top   []store.FiveStanding
	Last  *store.FiveWinner
}

const fivePath = "/api/matches/demo/five"

func ownFives(t *testing.T, a *running, path, token string) []fiveView {
	t.Helper()
	r := call(t, a, "GET", path, token, nil)
	if r.Status != 200 {
		t.Fatalf("own fives: %d %s", r.Status, r.Raw)
	}
	return decode[struct{ Fives []fiveView }]([]byte(r.Raw)).Fives
}

// tables follows the live table of a match. It returns the latest one.
func tables(t *testing.T, a *running, id string) func() fiveTable {
	t.Helper()
	conn, _, err := websocket.Dial(context.Background(), "ws://"+a.Addr+"/ws?matchId="+id, nil)
	if err != nil {
		t.Fatal(err)
	}
	conn.SetReadLimit(1 << 20)
	t.Cleanup(func() { conn.CloseNow() })
	var mu sync.Mutex
	var latest fiveTable
	go func() {
		for {
			_, data, err := conn.Read(context.Background())
			if err != nil {
				return
			}
			if table := decode[fiveTable](data); table.Type == "fives" {
				mu.Lock()
				latest = table
				mu.Unlock()
			}
		}
	}()
	return func() fiveTable { mu.Lock(); defer mu.Unlock(); return latest }
}

func TestPickingAFive(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	a.reaches(t, 1) // over 1 has started
	fan := signUp(t, a, "fan@example.com").Token
	five := fields{"players": []string{"Ishaan Velkar", "Sahil Mhatre", "Neel Kadam", "Aarush Bodhan", "Zubin Shaikh"}, "captain": "Neel Kadam", "vice": "Zubin Shaikh"}
	other := func(name string, value any) fields {
		changed := fields{}
		for k, v := range five {
			changed[k] = v
		}
		changed[name] = value
		return changed
	}
	if raw := call(t, a, "GET", fivePath, fan, nil).Raw; raw != `{"fives":[]}` {
		t.Errorf("a newcomer's fives: %s", raw)
	}
	for _, c := range []struct {
		name, token string
		body        any
		want        int
	}{
		{"signed out", "", five, 401},
		{"not JSON", fan, "hello", 400},
		{"nothing", fan, fields{}, 400},
		{"four players", fan, other("players", []string{"Ishaan Velkar", "Neel Kadam", "Aarush Bodhan", "Zubin Shaikh"}), 400},
		{"four from one team", fan, other("players", []string{"Ishaan Velkar", "Sahil Mhatre", "Neel Kadam", "Rohan Naik", "Zubin Shaikh"}), 400},
		{"a captain from outside", fan, other("captain", "Rohan Naik"), 400},
		{"a good one", fan, five, 201},
		{"the same again", fan, five, 409},
		{"another one", fan, other("captain", "Ishaan Velkar"), 409},
	} {
		if r := call(t, a, "POST", fivePath, c.token, c.body); r.Status != c.want || (c.want != 201) != (r.Error != "") {
			t.Errorf("%s: %d %s, want %d", c.name, r.Status, r.Raw, c.want)
		}
	}
	for _, method := range []string{"GET", "POST"} {
		if r := call(t, a, method, "/api/matches/nope/five", fan, nil); r.Status != 404 {
			t.Errorf("%s for an unknown match: %d", method, r.Status)
		}
	}
	mine := ownFives(t, a, fivePath, fan)
	if len(mine) != 1 || mine[0].Captain != "Neel Kadam" || mine[0].Innings != 1 || mine[0].Over != 2 || mine[0].Base != nil || mine[0].Points != 0 {
		t.Errorf("saved during over 1: %+v", mine)
	}
	if err := mine[0].Rival.Check(cricket.DemoMatch()); err != nil {
		t.Errorf("the rival: %v", err)
	}
	if raw := call(t, a, "GET", "/api/matches/demo/form", "", nil).Raw; raw != `{"matches":0,"points":{}}` {
		t.Errorf("form before anything has been played: %s", raw)
	}
}

func TestOneFivePerMatchEvenAtOnce(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	servers := []*running{boot(t, Config{DatabaseURL: db, BallInterval: slow}), boot(t, Config{DatabaseURL: db, BallInterval: slow})}
	servers[1].reaches(t, 1)
	fan := signUp(t, servers[0], "fan@example.com").Token
	five := cricket.Rival(cricket.DemoMatch(), servers[0].state(), cricket.OverID{Loop: 1, Innings: 1, Over: 1}, cricket.SecureRng)
	got := map[int]int{}
	var mu sync.Mutex
	var all sync.WaitGroup
	for i := range 20 {
		all.Go(func() {
			r := call(t, servers[i%2], "POST", fivePath, fan, five)
			mu.Lock()
			defer mu.Unlock()
			got[r.Status]++
		})
	}
	all.Wait()
	if got[201] != 1 || got[409] != 19 {
		t.Errorf("20 fives at once: %v", got)
	}
}

// Fans join at different moments of a fast match, on two servers. No five may count a ball that
// was bowled before it was saved, and in the end every point is worked out again from the balls.
func TestFivesOverWholeMatches(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	cfg := Config{DatabaseURL: db, RedisURL: redis, BallInterval: slow}
	// Signing up takes a while, so they do that before the match gets going.
	early := boot(t, cfg)
	tokens := make([]string, 40)
	var all sync.WaitGroup
	for i := range tokens {
		all.Go(func() { tokens[i] = signUp(t, early, fmt.Sprintf("fan%d@example.com", i)).Token })
	}
	all.Wait()
	early.shut(t)
	cfg.BallInterval = 10 * time.Millisecond
	servers := []*running{boot(t, cfg), boot(t, cfg)}
	watch := []func() fiveTable{tables(t, servers[0], "demo"), tables(t, servers[1], "demo")}
	m := cricket.DemoMatch()

	type entry struct {
		token string
		five  fiveView
		seq   int // the ball that had been bowled for sure when it was sent
	}
	var entries []entry
	for i, token := range tokens {
		a := servers[i%2]
		// One every six balls, however fast they come, and the last four in the second match.
		waitFor(t, "the ball for the next fan", func() bool {
			now := a.state()
			return now.Loop > 1 || i < len(tokens)-4 && now.Seq >= 6*i
		})
		seq := a.state().Seq
		five := cricket.Rival(m, a.state(), a.state().NextOver(m), cricket.SecureRng)
		r := call(t, a, "POST", fivePath, token, five)
		if r.Status != 201 {
			t.Fatalf("fan %d: %d %s", i, r.Status, r.Raw)
		}
		entries = append(entries, entry{token, decode[struct{ Five fiveView }]([]byte(r.Raw)).Five, seq})
	}
	waitFor(t, "the second match", func() bool { return servers[0].state().Loop >= 2 })
	waitFor(t, "the third match", func() bool { return servers[0].state().Loop == 3 && servers[1].state().Loop == 3 })
	for i, table := range watch {
		waitFor(t, fmt.Sprintf("the winner of the second match on server %d", i+1), func() bool { last := table().Last; return last != nil && last.Loop == 2 })
	}
	for _, a := range servers {
		a.shut(t)
	}

	saved, err := store.Open(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	defer saved.Close()
	balls, err := saved.PastBalls(context.Background(), "demo", 3)
	if err != nil {
		t.Fatal(err)
	}
	a := boot(t, cfg)
	loops, best := map[int]int{}, map[int]float64{}
	for i, e := range entries {
		mine := ownFives(t, a, fivePath, e.token)
		if len(mine) != 1 {
			t.Fatalf("fan %d has %+v", i, mine)
		}
		got := mine[0]
		loops[got.Loop]++
		// Every ball from that over on, one by one.
		sum, late := map[string]int{}, 0
		var state *cricket.State
		for _, b := range balls {
			if b.Loop != got.Loop {
				continue
			}
			if state == nil {
				state = cricket.NewLoop(m, b.Loop, b.Seq-1)
			}
			after, err := cricket.Apply(m, state, b)
			if err != nil {
				t.Fatal(err)
			}
			if (cricket.OverID{Innings: b.Innings, Over: b.Over}).Compare(cricket.OverID{Innings: got.Innings, Over: got.Over}) >= 0 {
				if b.Seq <= e.seq {
					late++
				}
				for name, n := range after.Points {
					sum[name] += n - state.Points[name]
				}
			}
			state = after
		}
		if late > 0 {
			t.Errorf("fan %d gets points for %d balls from before they picked", i, late)
		}
		if want, rival := e.five.Earned(sum, nil), e.five.Rival.Earned(sum, nil); got.Points != want || got.RivalPoints != rival {
			t.Errorf("fan %d: %v and %v points, want %v and %v", i, got.Points, got.RivalPoints, want, rival)
		}
		best[got.Loop] = max(best[got.Loop], got.Points)
	}
	if loops[1] < 3 || loops[2] < 1 {
		t.Fatalf("this test needs fives in both matches: %v", loops)
	}
	for i, table := range watch {
		if last := table().Last; last == nil || last.Loop != 2 || last.Points != best[2] {
			t.Errorf("server %d says that %+v won the second match, want %v points", i+1, last, best[2])
		}
	}
	form := decode[struct {
		Matches int
		Points  map[string]int
	}]([]byte(call(t, a, "GET", "/api/matches/demo/form", "", nil).Raw))
	if form.Matches != 2 || len(form.Points) < 15 {
		t.Errorf("form after two matches: %+v", form)
	}
}

// A match that is scored by hand: every ball shows on the table of both servers, a ball that is
// taken back takes its points along, and a new name for a player does not lose the pick.
func TestFivesInAMatchScoredByHand(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	cfg := Config{DatabaseURL: db, RedisURL: redis, AdminEmail: adminEmail, AdminPassword: adminPassword}
	a, b := boot(t, cfg), boot(t, cfg)
	admin := login(t, a, adminEmail, adminPassword).Token
	created := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"scoring": "manual", "overs": 1}))
	id := created.Settings.ID
	waitFor(t, "the other server to have it", func() bool { return b.rooms.Room(id) != nil })
	path, five := "/matches/"+id, "/api/matches/"+id+"/five"
	fan, friend := signUp(t, a, "fan@example.com").Token, signUp(t, b, "friend@example.com").Token
	mine := fields{"players": []string{"AA A", "AA B", "AA C", "BB E", "BB F"}, "captain": "AA A", "vice": "BB E"}
	theirs := fields{"players": []string{"AA D", "AA E", "BB A", "BB B", "BB C"}, "captain": "BB B", "vice": "BB C"}
	for token, body := range map[string]fields{fan: mine, friend: theirs} {
		if r := call(t, a, "POST", five, token, body); r.Status != 201 {
			t.Fatal(r.Raw)
		}
	}
	watch := []func() fiveTable{tables(t, a, id), tables(t, b, id)}
	shows := func(what string, want ...float64) {
		t.Helper()
		for i, table := range watch {
			waitFor(t, fmt.Sprintf("%s on server %d", what, i+1), func() bool {
				var got []float64
				for _, line := range table().Top {
					got = append(got, line.Points)
				}
				return slices.Equal(got, want)
			})
		}
		// The fan's own page says the same.
		if got := ownFives(t, b, five, fan)[0]; got.Points != want[0] && got.Points != want[1] || got.Of != 2 || got.Rank == 0 {
			t.Errorf("%s: the fan sees %+v", what, got)
		}
	}
	manage(t, a, 200, "POST", path+"/phase", admin, fields{"phase": "live"})
	shows("before the first ball", 0, 0)

	seq := 0
	score := func(play fields) {
		t.Helper()
		seq = manage(t, a, 201, "POST", path+"/ball", admin, fields{"seq": seq, "play": play}).State.Seq
	}
	score(fields{"bowler": "BB E", "runs": 6}) // the captain: twice 6 and 2
	shows("a six by the captain", 16, 0)
	score(fields{"runs": 0}) // one and a half
	shows("a dot ball by the vice-captain", 17.5, 0)
	// 20 for the wicket, times 1.5, and 1.5 for no run; the catch is 8 for a vice-captain.
	score(fields{"wicket": fields{"kind": "caught", "player": "AA A", "fielder": "BB C"}})
	shows("a wicket", 49, 12)
	seq = manage(t, b, 200, "POST", path+"/undo", admin, fields{"seq": seq}).State.Seq
	shows("the wicket taken back", 17.5, 0)

	// The friend's captain gets another name, and stays the captain.
	settings := manage(t, a, 200, "GET", path, admin, nil)
	settings.Match.Teams[1].Players[1].Name = "Rahul"
	manage(t, a, 200, "PATCH", path, admin, fields{"version": settings.Settings.Version, "teams": settings.Match.Teams})
	if got := ownFives(t, a, five, friend)[0]; got.Captain != "Rahul" || !slices.Contains(got.Players, "Rahul") {
		t.Errorf("after the new name: %+v", got)
	}
	seq = manage(t, a, 200, "GET", path, admin, nil).State.Seq

	for range 4 {
		score(fields{"runs": 1})
	}
	late := signUp(t, a, "late@example.com").Token
	if r := call(t, a, "POST", five, late, mine); r.Status != 201 {
		t.Errorf("a five for the second innings: %s", r.Raw)
	}
	if got := ownFives(t, a, five, late); len(got) != 1 || got[0].Innings != 2 || got[0].Over != 1 || got[0].Points != 0 {
		t.Errorf("a five for the second innings: %+v", got)
	}
	score(fields{"bowler": "AA E", "runs": 6})
	if r := call(t, a, "POST", five, signUp(t, a, "later@example.com").Token, mine); r.Status != 409 {
		t.Errorf("in the last over of a match that is not repeated: %d %s", r.Status, r.Raw)
	}
	score(fields{"runs": 6}) // wins it
	final := ownFives(t, b, five, fan)[0]
	if final.Base == nil || final.Of != 3 {
		t.Errorf("a match that is over stays on the scoreboard, and so do its fives: %+v", final)
	}
	manage(t, a, 200, "DELETE", path, admin, nil)
}

// A chase can be won before the over from which a five counts. Then it plays in the next match.
func TestAFiveThatNeverGotToPlay(t *testing.T) {
	t.Parallel()
	// Look for a match in which the chase is over early.
	m, seed, ends := cricket.DemoMatch(), uint64(0), 20
	for ; ends > 14; seed++ {
		rng := rand.New(rand.NewPCG(seed+1, 0)).Float64
		state := cricket.NewLoop(m, 1, 0)
		for state.Result == "" {
			var err error
			if _, state, err = cricket.Simulate(m, state, rng, time.Now()); err != nil {
				t.Fatal(err)
			}
		}
		ends = state.Current().Over.Number
	}
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow, rng: rand.New(rand.NewPCG(seed, 0)).Float64})
	a.reaches(t, 1)
	for a.state().Current().Number != 2 || a.state().Current().Over.Number != ends {
		a.bowl(t, admin)
	}
	if a.state().Result != "" {
		t.Fatal("the match is over already, so this tests nothing")
	}
	token := signUp(t, a, "fan@example.com").Token
	five := cricket.Rival(m, a.state(), a.state().NextOver(m), cricket.SecureRng)
	if r := call(t, a, "POST", fivePath, token, five); r.Status != 201 {
		t.Fatal(r.Raw)
	}
	if got := ownFives(t, a, fivePath, token)[0]; got.Loop != 1 || got.Over != ends+1 {
		t.Fatalf("picked during over %d: %+v", ends, got)
	}
	for a.state().Loop == 1 {
		a.bowl(t, admin)
	}
	got := ownFives(t, a, fivePath, token)
	if len(got) != 1 || got[0].Loop != 2 || got[0].Innings != 1 || got[0].Over != 1 || got[0].Base == nil {
		t.Errorf("after the first ball of the next match: %+v", got)
	}
}
