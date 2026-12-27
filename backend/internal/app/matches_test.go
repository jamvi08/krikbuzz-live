package app

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// These are about many matches, and the people who may change them.

type portal struct {
	Settings struct {
		ID, Title, Phase, Status, Scoring, Pitch, Note string
		Shown, Demo, Repeats                           bool
		Overs, Version                                 int
		StartsAt                                       *string
	}
	Match      cricket.Match
	State      cricket.State
	Ball       *cricket.Ball
	Matches    []struct{ ID, Status, Title string }
	Moderators []store.Moderator
	Password   string
	Error      string
}

// manage calls the admin portal and expects this status.
func manage(t *testing.T, a *running, want int, method, path, token string, body any) (p portal) {
	t.Helper()
	r := call(t, a, method, "/api/admin"+path, token, body)
	if r.Status != want {
		t.Fatalf("%s %s: %d %s, want %d", method, path, r.Status, r.Raw, want)
	}
	if err := json.Unmarshal([]byte(r.Raw), &p); err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	return p
}

func side(id string) cricket.Team {
	team := cricket.Team{ID: id, Name: "Team " + strings.ToUpper(id), Short: strings.ToUpper(id)}
	for i, role := range []string{"bat", "wk", "bat", "all", "bowl", "bowl"} {
		p := cricket.Player{Name: fmt.Sprintf("%s %c", strings.ToUpper(id), 'A'+i), Role: role}
		if role == "all" || role == "bowl" {
			p.Bowls = "pace"
		}
		team.Players = append(team.Players, p)
	}
	return team
}

func newMatch(change fields) fields {
	body := fields{"title": "Final", "venue": "Eden", "overs": 3, "teams": []cricket.Team{side("aa"), side("bb")}}
	for name, value := range change {
		body[name] = value
	}
	return body
}

// viewer follows a match the way a page does: it works out the scoreboard by itself.
type viewer struct {
	conn  *websocket.Conn
	state chan cricket.State // the latest
	told  chan live.Status   // all of them
	whole chan int           // the seq of every scoreboard it was sent whole
}

func view(t *testing.T, a *running, id, since string) *viewer {
	t.Helper()
	conn, _, err := websocket.Dial(context.Background(), "ws://"+a.Addr+"/ws?matchId="+id+since, nil)
	if err != nil {
		t.Fatal(err)
	}
	conn.SetReadLimit(1 << 20)
	t.Cleanup(func() { conn.CloseNow() })
	v := &viewer{conn, make(chan cricket.State, 1), make(chan live.Status, 100), make(chan int, 100)}
	go func() {
		var match cricket.Match
		var state *cricket.State
		for {
			_, data, err := conn.Read(context.Background())
			if err != nil {
				close(v.told)
				return
			}
			var message struct {
				Type  string
				Seq   int
				Match cricket.Match
				State cricket.State
			}
			json.Unmarshal(data, &message)
			switch message.Type {
			case "snapshot":
				match, state = message.Match, &message.State
				select {
				case v.whole <- state.Seq:
				default: // enough of them
				}
			case "status":
				v.told <- decode[live.Status](data)
				continue
			case "ball":
				if state == nil || message.Seq <= state.Seq {
					continue
				}
				if message.Seq != state.Seq+1 {
					t.Errorf("ball %d came after %d, so the page has to start again", message.Seq, state.Seq)
				}
				next, err := cricket.Apply(&match, state, decode[cricket.Ball](data))
				if err != nil {
					t.Errorf("a page cannot follow: %v", err)
					return
				}
				state = next
			default:
				continue
			}
			select {
			case <-v.state:
			default:
			}
			v.state <- *state
		}
	}()
	return v
}

// sees waits until the page has this scoreboard.
func (v *viewer) sees(t *testing.T, want *cricket.State) {
	t.Helper()
	timeout := time.After(10 * time.Second)
	for {
		select {
		case got := <-v.state:
			if got.Seq < want.Seq {
				continue
			}
			a, _ := json.Marshal(got)
			b, _ := json.Marshal(want)
			if string(a) != string(b) {
				t.Errorf("the page has\n%s\nand the server\n%s", a, b)
			}
			return
		case <-timeout:
			t.Fatalf("the page never got to %d", want.Seq)
		}
	}
}

func (v *viewer) hears(t *testing.T, phase string) live.Status {
	t.Helper()
	select {
	case s := <-v.told:
		if s.Phase != phase {
			t.Fatalf("told %+v, want %s", s, phase)
		}
		return s
	case <-time.After(5 * time.Second):
		t.Fatalf("not told that the match is %s", phase)
		return live.Status{}
	}
}

func TestWhoMayDoWhat(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t)})
	fan := signUp(t, a, "fan@example.com").Token
	signUp(t, a, "mod@example.com")
	mine := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"scoring": "manual"})).Settings.ID
	theirs := manage(t, a, 201, "POST", "/matches", admin, newMatch(nil)).Settings.ID
	made := manage(t, a, 201, "POST", "/moderators", admin, fields{"email": "Mod@example.com", "matches": []string{mine, "nope"}})
	if len(made.Moderators) != 1 || made.Password != "" || !slices.Equal(made.Moderators[0].Matches, []string{mine}) {
		t.Fatalf("moderators: %+v", made)
	}
	userID := made.Moderators[0].ID
	mod := login(t, a, "mod@example.com", "secret1").Token
	if role := call(t, a, "GET", "/api/auth/me", mod, nil).User.Role; role != "moderator" {
		t.Errorf("the moderator is a %s", role)
	}

	// Status codes for: nobody, a fan, a moderator with another match, and the moderator of this one.
	for _, c := range []struct {
		method, path string
		body         any
		mod          [2]int // on somebody else's match, on their own
	}{
		{"GET", "/matches/%s", nil, [2]int{403, 200}},
		{"PATCH", "/matches/%s", fields{"title": "Semi-final"}, [2]int{403, 200}},
		{"PATCH", "/matches/%s", fields{"shown": false}, [2]int{403, 403}},
		{"POST", "/matches/%s/phase", fields{"phase": "live"}, [2]int{403, 200}},
		{"POST", "/matches/%s/ball", fields{"seq": 1, "play": fields{"bowler": "BB E", "runs": 1}}, [2]int{403, 201}}, // the new title was 1
		{"POST", "/matches/%s/undo", fields{"seq": 2}, [2]int{403, 200}},
		{"DELETE", "/matches/%s", nil, [2]int{403, 403}},
		{"POST", "/matches", newMatch(nil), [2]int{403, 403}},
		{"GET", "/moderators", nil, [2]int{403, 403}},
		{"POST", "/moderators", fields{"email": "fan@example.com"}, [2]int{403, 403}},
		{"PUT", "/moderators/" + userID, fields{"matches": []string{mine, theirs}}, [2]int{403, 403}},
		{"DELETE", "/moderators/" + userID, nil, [2]int{403, 403}},
	} {
		at := func(id string) string {
			if strings.Contains(c.path, "%s") {
				return fmt.Sprintf(c.path, id)
			}
			return c.path
		}
		for _, id := range []string{mine, "demo", "nope"} {
			manage(t, a, 401, c.method, at(id), "", c.body)
			manage(t, a, 403, c.method, at(id), fan, c.body)
		}
		for _, id := range []string{theirs, "demo", "nope"} {
			manage(t, a, c.mod[0], c.method, at(id), mod, c.body)
		}
		manage(t, a, c.mod[1], c.method, at(mine), mod, c.body)
	}
	manage(t, a, 403, "GET", "/matches", fan, nil)
	if got := manage(t, a, 200, "GET", "/matches", mod, nil).Matches; len(got) != 1 || got[0].ID != mine {
		t.Errorf("the moderator sees %+v", got)
	}
	if got := manage(t, a, 200, "GET", "/matches", admin, nil).Matches; len(got) != 3 || got[0].ID != "demo" {
		t.Errorf("the admin sees %+v", got)
	}
	// The simulator of the judges' contract is for the admin only.
	if r := call(t, a, "POST", "/api/matches/"+mine+"/simulate", mod, nil); r.Status != 403 {
		t.Errorf("a moderator got %d from simulate", r.Status)
	}

	// Taking a match away works at once, with the sign-in they already have.
	manage(t, a, 200, "PUT", "/moderators/"+userID, admin, fields{"matches": []string{theirs}})
	manage(t, a, 403, "GET", "/matches/"+mine, mod, nil)
	manage(t, a, 200, "GET", "/matches/"+theirs, mod, nil)
	if left := manage(t, a, 200, "DELETE", "/moderators/"+userID, admin, nil); len(left.Moderators) != 0 {
		t.Errorf("still there: %+v", left.Moderators)
	}
	manage(t, a, 403, "GET", "/matches", mod, nil)
	manage(t, a, 404, "PUT", "/moderators/"+userID, admin, fields{"matches": []string{theirs}})
	if r := login(t, a, "mod@example.com", "secret1"); r.Status != 200 || r.User.Role != "fan" {
		t.Errorf("a former moderator: %+v", r.User)
	}
}

func TestAddingModerators(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t)})
	manage(t, a, 400, "POST", "/moderators", admin, fields{"email": "nonsense"})
	manage(t, a, 400, "POST", "/moderators", admin, fields{"email": "new@example.com"}) // a name is needed
	made := manage(t, a, 201, "POST", "/moderators", admin, fields{"email": "new@example.com", "name": "Asha", "matches": []string{"demo"}})
	if len(made.Password) < 12 {
		t.Fatalf("the new account has the password %q", made.Password)
	}
	in := login(t, a, "new@example.com", made.Password)
	if in.Status != 200 || in.User.Role != "moderator" || in.User.Name != "Asha" {
		t.Errorf("the new moderator: %d %+v", in.Status, in.User)
	}
	if strings.Contains(call(t, a, "GET", "/api/admin/moderators", admin, nil).Raw, made.Password) {
		t.Error("the password is shown again")
	}
	manage(t, a, 409, "POST", "/moderators", admin, fields{"email": "new@example.com"})
	manage(t, a, 409, "POST", "/moderators", admin, fields{"email": adminEmail})
	// A moderator of the demo can change it, but not stop it.
	manage(t, a, 200, "PATCH", "/matches/demo", in.Token, fields{"pitch": "batting"})
	manage(t, a, 422, "POST", "/matches/demo/phase", in.Token, fields{"phase": "paused"})
}

// Where emails work, an account counts only once its owner has shown that the email is theirs.
func TestAStrangerIsNotMadeModerator(t *testing.T) {
	t.Parallel()
	a, mails := withMail(t, time.Millisecond)
	admin := login(t, a, "boss@fans.in", adminPassword).Token
	squatter := signUp(t, a, "asha@gmail.com")
	manage(t, a, 409, "POST", "/moderators", admin, fields{"email": "asha@gmail.com"})
	_, code := mails.code(t, 1)
	if r := call(t, a, "POST", "/api/auth/confirm", squatter.Token, fields{"code": code}); r.Status != 200 {
		t.Fatalf("confirm: %s", r.Raw)
	}
	manage(t, a, 201, "POST", "/moderators", admin, fields{"email": "asha@gmail.com"})
}

func TestTheLifeOfAMatch(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	cfg := Config{DatabaseURL: db, RedisURL: redis, AdminEmail: adminEmail, AdminPassword: adminPassword, BallInterval: 20 * time.Millisecond}
	a, b := boot(t, cfg), boot(t, cfg)
	admin := login(t, a, adminEmail, adminPassword).Token

	made := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"repeats": true, "note": "  Gates open\nat six "}))
	id := made.Settings.ID
	if s := made.Settings; s.Phase != "upcoming" || !s.Shown || s.Note != "Gates open at six" || !strings.HasPrefix(id, "aa-bb-") {
		t.Errorf("the new match: %+v", s)
	}
	waitFor(t, "the other server to have it", func() bool { return b.rooms.Room(id) != nil })
	var list struct {
		Matches []struct{ ID, Status, Note string }
	}
	if get(t, b, "/api/matches", &list); len(list.Matches) != 2 || list.Matches[0].ID != "demo" || list.Matches[1].Status != "upcoming" || list.Matches[1].Note == "" {
		t.Errorf("fans see %+v", list)
	}
	fan := view(t, b, id, "")
	fan.hears(t, "upcoming")
	seq := func(on *running) int { return on.rooms.Feed(id).State().Seq }
	if time.Sleep(100 * time.Millisecond); seq(a) != 0 || seq(b) != 0 {
		t.Error("it is played before it has started")
	}

	manage(t, a, 200, "POST", "/matches/"+id+"/phase", admin, fields{"phase": "live"})
	fan.hears(t, "live")
	waitFor(t, "balls", func() bool { return seq(a) > 50 && seq(b) > 50 }) // into the second repeat
	manage(t, b, 200, "POST", "/matches/"+id+"/phase", admin, fields{"phase": "paused", "note": "Rain"})
	at := sql(t, db, `select last_seq from matches where id = '`+id+`'`)
	if told := fan.hears(t, "paused"); told.Note != "Rain" {
		t.Errorf("told %+v", told)
	}
	if time.Sleep(150 * time.Millisecond); sql(t, db, `select last_seq from matches where id = '`+id+`'`) != at {
		t.Error("a ball was bowled after the match was paused")
	}
	fan.sees(t, b.rooms.Feed(id).State())
	if a.state().Seq < 20 {
		t.Error("the demo stands still too")
	}
	manage(t, a, 200, "POST", "/matches/"+id+"/phase", admin, fields{"phase": "live"})
	if told := fan.hears(t, "live"); told.Note != "" {
		t.Errorf("the rain has stopped, but fans are told %+v", told)
	}
	waitFor(t, "play to go on", func() bool { return seq(b) > at+5 })

	// Switched off, it is gone for fans, and nothing is played.
	manage(t, a, 200, "PATCH", "/matches/"+id, admin, fields{"shown": false})
	at = sql(t, db, `select last_seq from matches where id = '`+id+`'`)
	fan.hears(t, "off")
	waitFor(t, "both servers to know", func() bool { return a.shows(id)+b.shows(id) == 0 })
	for _, path := range []string{"", "/balls", "/chat", "/leaderboard", "/commentary"} {
		var none struct{ Error string }
		if status := get(t, b, "/api/matches/"+id+path, &none); status != 404 {
			t.Errorf("%s of a hidden match: %d", path, status)
		}
	}
	if time.Sleep(100 * time.Millisecond); sql(t, db, `select last_seq from matches where id = '`+id+`'`) != at {
		t.Error("a match that is switched off is played")
	}
	manage(t, a, 200, "PATCH", "/matches/"+id, admin, fields{"shown": true})
	fan.hears(t, "live")

	// Deleted, it is gone for good, whoever has been in it.
	who := signUp(t, a, "fan@example.com")
	if r := call(t, a, "POST", "/api/matches/"+id+"/chat", who.Token, fields{"text": "hello"}); r.Status != 201 {
		t.Fatalf("chat: %s", r.Raw)
	}
	manage(t, a, 200, "DELETE", "/matches/"+id, admin, nil)
	fan.hears(t, "off")
	waitFor(t, "the other server to forget it", func() bool { return b.rooms.Room(id) == nil })
	for _, table := range []string{"balls", "stories", "chat_messages", "predictions"} {
		if n := sql(t, db, `select count(*) from `+table+` where match_id = '`+id+`'`); n != 0 {
			t.Errorf("%d %s are left", n, table)
		}
	}
	manage(t, a, 404, "GET", "/matches/"+id, admin, nil)
}

// shows is 1 if fans can see this match here.
func (a *running) shows(id string) int {
	if room := a.rooms.Room(id); room != nil && room.Feed.Fixture().Shown {
		return 1
	}
	return 0
}

func TestAMatchStartsOnTimeAndEndsOnce(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: 5 * time.Millisecond, followEvery: 10 * time.Millisecond})
	at := time.Now().Add(1500 * time.Millisecond)
	id := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"startsAt": at.Format(time.RFC3339Nano), "overs": 2})).Settings.ID
	fan := view(t, a, id, "")
	if told := fan.hears(t, "upcoming"); told.StartsAt == nil {
		t.Error("fans are not told when it starts")
	}
	if told := fan.hears(t, "live"); time.Now().Before(at) || time.Since(at) > 3*time.Second || told.StartsAt != nil {
		t.Errorf("started %v after its time: %+v", time.Since(at), told)
	}
	if told := fan.hears(t, "finished"); told.Repeats {
		t.Errorf("told %+v", told)
	}
	end := a.rooms.Feed(id).State()
	if end.Result == "" || end.Loop != 1 {
		t.Errorf("ended with %+v", end)
	}
	fan.sees(t, end)
	if time.Sleep(100 * time.Millisecond); a.rooms.Feed(id).State().Seq != end.Seq {
		t.Error("it is played again")
	}
	var list struct {
		Matches []struct{ ID, Status, Result string }
	}
	if get(t, a, "/api/matches", &list); list.Matches[1].Status != "finished" || list.Matches[1].Result != string(end.Result) {
		t.Errorf("fans see %+v", list.Matches[1])
	}
	manage(t, a, 422, "POST", "/matches/"+id+"/phase", admin, fields{"phase": "live"})
	// There is no next match to predict.
	who := signUp(t, a, "fan@example.com").Token
	for _, innings := range []int{1, 2} {
		r := call(t, a, "POST", "/api/matches/"+id+"/predictions", who, fields{"innings": innings, "over": 1, "bucket": "0-5"})
		if r.Status != 409 {
			t.Errorf("a prediction for a match that is over: %d %s", r.Status, r.Raw)
		}
	}
}

func TestScoringByHand(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	cfg := Config{DatabaseURL: db, RedisURL: redis, AdminEmail: adminEmail, AdminPassword: adminPassword}
	a, b := boot(t, cfg), boot(t, cfg)
	admin := login(t, a, adminEmail, adminPassword).Token
	id := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"scoring": "manual", "overs": 2})).Settings.ID
	waitFor(t, "the other server to have it", func() bool { return b.rooms.Room(id) != nil })
	path := "/matches/" + id
	manage(t, a, 422, "POST", path+"/ball", admin, fields{"seq": 0, "play": fields{"bowler": "BB E"}}) // not started
	manage(t, b, 200, "POST", path+"/phase", admin, fields{"phase": "live"})

	guess := signUp(t, a, "fan@example.com").Token
	if r := call(t, a, "POST", "/api/matches/"+id+"/predictions", guess, fields{"innings": 1, "over": 1, "bucket": "11+"}); r.Status != 201 {
		t.Fatalf("predict: %s", r.Raw)
	}
	points := func() string {
		return strings.TrimSpace(call(t, b, "GET", "/api/matches/"+id+"/predictions", guess, nil).Raw)
	}
	fan := view(t, b, id, "")
	seq, servers := 0, []*running{a, b}
	turn := 0
	score := func(play fields) portal {
		t.Helper()
		turn++ // the servers take turns, as they do behind the proxy
		p := manage(t, servers[turn%2], 201, "POST", path+"/ball", admin, fields{"seq": seq, "play": play})
		if p.Ball == nil || p.Ball.Seq != seq+1 || p.State.Seq != seq+1 {
			t.Fatalf("after %d came %+v", seq, p.Ball)
		}
		seq = p.State.Seq
		return p
	}
	score(fields{"bowler": "BB E", "runs": 4})
	// A second tap on the same button, on either server, does not count.
	for _, server := range servers {
		manage(t, server, 409, "POST", path+"/ball", admin, fields{"seq": seq - 1, "play": fields{"runs": 4}})
	}
	manage(t, a, 422, "POST", path+"/ball", admin, fields{"play": fields{"runs": 4}})
	manage(t, a, 422, "POST", path+"/ball", admin, fields{"seq": seq, "play": fields{"runs": 9}})
	manage(t, b, 422, "POST", path+"/ball", admin, fields{}) // the computer does not bowl here
	for range 4 {
		score(fields{"runs": 1})
	}
	before := score(fields{"extra": "wide"}).State
	score(fields{"runs": 6})
	if got := points(); !strings.Contains(got, `"runs":15,"points":10`) {
		t.Errorf("the over brought 15, but the prediction is %s", got)
	}
	fan.sees(t, a.rooms.Feed(id).State())

	// That six was a mistake. Taking it back also takes back its points.
	manage(t, a, 409, "POST", path+"/undo", admin, fields{"seq": seq - 1})
	undone := manage(t, b, 200, "POST", path+"/undo", admin, fields{"seq": seq})
	seq++ // it takes a number of its own
	before.Seq = seq
	if !reflect.DeepEqual(undone.State, before) {
		t.Errorf("taking a ball back gave\n%+v\nwant\n%+v", undone.State, before)
	}
	fan.sees(t, &before)
	if got := points(); !strings.Contains(got, `"runs":null,"points":null`) {
		t.Errorf("the points are still there: %s", got)
	}
	waitFor(t, "the other server to know", func() bool { return a.rooms.Feed(id).State().Seq == seq })
	// Somebody who was away while it happened gets everything again.
	away := view(t, a, id, fmt.Sprintf("&since=%d", seq-1))
	away.sees(t, &before)
	// And somebody who was not, does not.
	here := view(t, a, id, fmt.Sprintf("&since=%d", seq))
	here.hears(t, "live")
	if len(here.whole) != 0 {
		t.Error("the whole scoreboard was sent for nothing")
	}

	score(fields{"runs": 0})
	fan.sees(t, a.rooms.Feed(id).State())
	if got := points(); !strings.Contains(got, `"runs":9,"points":3`) {
		t.Errorf("the over brought 9, but the prediction is %s", got)
	}
	// All out, and then the chase.
	score(fields{"bowler": "BB F", "wicket": fields{"kind": "bowled"}})
	for range 4 {
		score(fields{"wicket": fields{"kind": "caught", "fielder": "BB A"}})
	}
	if inn := a.rooms.Feed(id).State(); inn.Seq != seq || !inn.Current().Done {
		waitFor(t, "the end of the innings", func() bool { return a.rooms.Feed(id).State().Current().Done })
	}
	score(fields{"bowler": "AA E", "runs": 6})
	last := score(fields{"runs": 6})
	if last.State.Result != "Team BB won by 5 wickets" || last.Settings.Phase != "finished" {
		t.Errorf("the end: %+v, %+v", last.State.Result, last.Settings)
	}
	fan.sees(t, &last.State)
	manage(t, b, 422, "POST", path+"/ball", admin, fields{"seq": seq, "play": fields{"runs": 1}})

	// Even the last ball can be taken back. Then the match goes on.
	again := manage(t, a, 200, "POST", path+"/undo", admin, fields{"seq": seq})
	if seq++; again.Settings.Phase != "live" || again.State.Result != "" || again.State.Current().Runs != 6 {
		t.Errorf("after taking back the last ball: %+v %+v", again.Settings, again.State)
	}
	score(fields{"runs": 3})
	if end := score(fields{"runs": 1}); end.Settings.Phase != "finished" {
		t.Errorf("it is %s", end.Settings.Phase)
	}
	// Take back everything there is.
	for n := sql(t, db, `select count(*) from balls where match_id = '`+id+`'`); n > 0; n-- {
		manage(t, servers[n%2], 200, "POST", path+"/undo", admin, fields{"seq": seq})
		seq++
	}
	if p := manage(t, a, 409, "POST", path+"/undo", admin, fields{"seq": seq}); p.Error == "" {
		t.Error("no reason given")
	}
	empty := b.rooms.Feed(id).State()
	if empty.Seq != seq || empty.Current().Runs != 0 || len(empty.Innings) != 1 {
		t.Errorf("with every ball taken back: %+v", empty)
	}
	fan.sees(t, empty)
	score(fields{"bowler": "BB E", "runs": 2})
	fan.sees(t, a.rooms.Feed(id).State())
}

// Lines are written beside the match, so one can be on its way about the very ball that is taken back.
func TestALineOnItsWayStopsNothing(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	a := boot(t, Config{DatabaseURL: db, RedisURL: redis, AdminEmail: adminEmail, AdminPassword: adminPassword, BallInterval: time.Second})
	admin := login(t, a, adminEmail, adminPassword).Token
	path := "/matches/" + manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"scoring": "manual"})).Settings.ID
	id := strings.TrimPrefix(path, "/matches/")
	manage(t, a, 200, "POST", path+"/phase", admin, fields{"phase": "live"})
	seq := manage(t, a, 201, "POST", path+"/ball", admin, fields{"seq": 0, "play": fields{"bowler": "BB E", "runs": 1}}).State.Seq
	seq = manage(t, a, 201, "POST", path+"/ball", admin, fields{"seq": seq, "play": fields{"runs": 4}}).State.Seq

	ctx := context.Background()
	conn, err := pgx.Connect(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	during := func(ball int, method, path string, body any) {
		t.Helper()
		tx, err := conn.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock('stories'::regclass::oid::int, hashtext($1))`, id); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, `insert into stories (match_id, seq, kind, body) values ($1, $2, 'summary', '{}')`, id, ball); err != nil {
			t.Fatal(err)
		}
		done := make(chan struct{})
		go func() {
			defer close(done)
			if r := call(t, a, method, "/api/admin"+path, admin, body); r.Status != 200 {
				t.Errorf("%s %s while a line is saved: %d %s", method, path, r.Status, r.Raw)
			}
		}()
		time.Sleep(200 * time.Millisecond) // it is waiting for us now
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		<-done
	}
	during(seq, "POST", path+"/undo", fields{"seq": seq})
	if n := sql(t, db, `select count(*) from balls where match_id = '`+id+`'`); n != 1 {
		t.Errorf("%d balls after one of two was taken back", n)
	}
	during(sql(t, db, `select max(seq) from balls where match_id = '`+id+`'`), "DELETE", path, nil)
	if n := sql(t, db, `select count(*) from stories where match_id = '`+id+`'`); n != 0 {
		t.Errorf("%d lines are left of a match that is gone", n)
	}
}

func TestTwoTapsAtOnceCountOnce(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	cfg := Config{DatabaseURL: db, AdminEmail: adminEmail, AdminPassword: adminPassword}
	a, b := boot(t, cfg), boot(t, cfg)
	admin := login(t, a, adminEmail, adminPassword).Token
	id := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"scoring": "manual"})).Settings.ID
	manage(t, a, 200, "POST", "/matches/"+id+"/phase", admin, fields{"phase": "live"})
	waitFor(t, "the other server to have it", func() bool {
		return b.rooms.Room(id) != nil && b.rooms.Feed(id).Fixture().Phase == "live"
	})
	for seq := range 5 {
		status := make(chan int, 8)
		for i := range 8 {
			go func() {
				status <- call(t, []*running{a, b}[i%2], "POST", "/api/admin/matches/"+id+"/ball", admin,
					fields{"seq": seq, "play": fields{"bowler": "BB E", "runs": 1}}).Status
			}()
		}
		saved := 0
		for range 8 {
			switch s := <-status; s {
			case 201:
				saved++
			case 409:
			default:
				t.Errorf("one of eight taps got %d", s)
			}
		}
		if n := sql(t, db, `select count(*) from balls where match_id = '`+id+`'`); saved != 1 || n != seq+1 {
			t.Fatalf("eight taps saved %d balls, and there are %d", saved, n)
		}
	}
}

func TestEditing(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t)})
	id := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"scoring": "manual"})).Settings.ID
	path := "/matches/" + id
	for what, body := range map[string]fields{
		"overs": {"overs": 0}, "speed": {"intervalMs": 100}, "pitch": {"pitch": "wet"}, "favourite": {"favourite": "xx"},
		"scoring": {"scoring": "guess"}, "time": {"startsAt": "tomorrow"}, "note": {"note": strings.Repeat("x", 141)}, "title": {"title": " \n "},
		"one team twice": {"teams": []cricket.Team{side("aa"), side("aa")}}, "one team": {"teams": []cricket.Team{side("aa")}},
	} {
		if p := manage(t, a, 422, "PATCH", path, admin, body); p.Error == "" {
			t.Errorf("%s: no reason given", what)
		}
		manage(t, a, 422, "POST", "/matches", admin, newMatch(body))
	}
	// Before the first ball everything can change, even who bats first.
	p := manage(t, a, 200, "PATCH", path, admin, fields{"teams": []cricket.Team{side("bb"), side("aa")}, "overs": 5, "favourite": "aa"})
	if p.State.Current().Batting != "bb" || p.Settings.Overs != 5 {
		t.Errorf("after swapping the teams: %+v", p.State.Current())
	}
	version := p.Settings.Version
	manage(t, a, 200, "PATCH", path, admin, fields{"title": "Grand final", "version": version})
	manage(t, a, 409, "PATCH", path, admin, fields{"title": "Too late", "version": version})

	manage(t, a, 200, "POST", path+"/phase", admin, fields{"phase": "live"})
	fan := view(t, a, id, "")
	seq := a.rooms.Feed(id).State().Seq
	seq = manage(t, a, 201, "POST", path+"/ball", admin, fields{"seq": seq, "play": fields{"bowler": "AA E", "runs": 1}}).State.Seq
	// Now what has been played has to stay.
	teams := func(change func(batting, bowling *cricket.Team)) fields {
		one, two := side("bb"), side("aa")
		change(&one, &two)
		return fields{"teams": []cricket.Team{one, two}}
	}
	if p := manage(t, a, 422, "PATCH", path, admin, teams(func(bat, _ *cricket.Team) { bat.Players[0].Name = "New" })); !strings.Contains(p.Error, "BB A") {
		t.Errorf("the reason does not say who: %q", p.Error)
	}
	// But who comes in next can change, and every page follows.
	manage(t, a, 200, "PATCH", path, admin, teams(func(bat, _ *cricket.Team) {
		bat.Name = "Blues"
		bat.Players[2], bat.Players[5] = bat.Players[5], bat.Players[2]
	}))
	seq++
	p = manage(t, a, 201, "POST", path+"/ball", admin, fields{"seq": seq, "play": fields{"wicket": fields{"kind": "lbw"}}})
	if inn := p.State.Current(); inn.Batters[2].Name != "BB F" {
		t.Errorf("in comes %s", inn.Batters[2].Name)
	}
	fan.sees(t, &p.State)
	// Rain: a shorter match.
	p = manage(t, a, 200, "PATCH", path, admin, fields{"overs": 1})
	fan.sees(t, &p.State)
	seq = p.State.Seq
	for range 4 {
		seq = manage(t, a, 201, "POST", path+"/ball", admin, fields{"seq": seq, "play": fields{"runs": 0}}).State.Seq
	}
	if !a.rooms.Feed(id).State().Current().Done {
		t.Error("a match of one over goes on after it")
	}
}

// Staff change a match while it is being played very fast, on two servers. Whatever they do,
// the balls that are stored have to add up, and both servers and a page have to agree.
func TestChangesInTheMiddleOfPlay(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	db := freshDatabase(t)
	cfg := Config{
		DatabaseURL: db, RedisURL: redis, AdminEmail: adminEmail, AdminPassword: adminPassword,
		BallInterval: 3 * time.Millisecond, followEvery: 5 * time.Millisecond,
	}
	a, b := boot(t, cfg), boot(t, cfg)
	admin := login(t, a, adminEmail, adminPassword).Token
	id := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"overs": 20, "repeats": true})).Settings.ID
	path := "/matches/" + id
	manage(t, a, 200, "POST", path+"/phase", admin, fields{"phase": "live"})
	waitFor(t, "the other server to have it", func() bool { return b.rooms.Room(id) != nil })
	fan := view(t, b, id, "")
	edits, refused := 0, 0
	// The slower the machine, the more has been played between two changes, and the fewer of them fit.
	for i := 0; i < 120 || i < 1000 && (edits < 20 || refused < 5 || a.rooms.Feed(id).State().Seq < 150); i++ {
		time.Sleep(time.Duration(rand.IntN(40)) * time.Millisecond)
		server := []*running{a, b}[rand.IntN(2)]
		if i%10 == 9 {
			manage(t, server, 200, "POST", path+"/phase", admin, fields{"phase": "paused"})
			manage(t, server, 200, "POST", path+"/phase", admin, fields{"phase": "live"})
			continue
		}
		one, two := side("aa"), side("bb")
		for _, team := range []*cricket.Team{&one, &two} {
			rand.Shuffle(4, func(i, j int) { team.Players[i+2], team.Players[j+2] = team.Players[j+2], team.Players[i+2] })
		}
		switch r := call(t, server, "PATCH", "/api/admin"+path, admin, fields{"teams": []cricket.Team{one, two}, "overs": 1 + rand.IntN(24)}); r.Status {
		case 200:
			edits++
		case 422: // it did not fit what had been played
			refused++
		default:
			t.Fatalf("editing: %d %s", r.Status, r.Raw)
		}
	}
	at := a.rooms.Feed(id).State().Seq
	waitFor(t, "play to go on", func() bool { return a.rooms.Feed(id).State().Seq > at+50 && b.rooms.Feed(id).State().Seq > at+50 })
	manage(t, a, 200, "POST", path+"/phase", admin, fields{"phase": "paused"})
	end := a.rooms.Feed(id).State()
	waitFor(t, "the servers to agree", func() bool { return reflect.DeepEqual(b.rooms.Feed(id).State(), end) })
	fan.sees(t, end)
	fixture, balls, err := a.store.Fixture(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	replayed, err := cricket.Replay(&fixture.Match, balls)
	if err != nil {
		t.Fatalf("the stored balls do not add up: %v", err)
	}
	replayed.Seq = fixture.LastSeq
	if !reflect.DeepEqual(replayed, end) {
		t.Error("the stored balls add up to another scoreboard")
	}
	t.Logf("%d changes made and %d refused in %d balls", edits, refused, end.Seq)
	if edits < 20 || refused < 5 || end.Seq < 150 {
		t.Error("too little happened to prove anything")
	}
}

func TestTheDemoSwitch(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	a, admin := bootWithAdmin(t, Config{DatabaseURL: db})
	a.reaches(t, 10)
	for _, body := range []fields{{"scoring": "manual"}, {"repeats": false}, {"intervalMs": 3000}} {
		manage(t, a, 422, "PATCH", "/matches/demo", admin, body)
	}
	for _, phase := range []string{"paused", "finished", "upcoming"} {
		manage(t, a, 422, "POST", "/matches/demo/phase", admin, fields{"phase": phase})
	}
	manage(t, a, 422, "DELETE", "/matches/demo", admin, nil)
	manage(t, a, 422, "POST", "/matches/demo/undo", admin, fields{"seq": 1})

	fan := view(t, a, "demo", "")
	fan.hears(t, "live")
	manage(t, a, 200, "PATCH", "/matches/demo", admin, fields{"shown": false})
	fan.hears(t, "off")
	var list struct{ Matches []any }
	if get(t, a, "/api/matches", &list); list.Matches == nil || len(list.Matches) != 0 {
		t.Errorf("with the demo off, fans see %+v", list)
	}
	if r := call(t, a, "POST", "/api/matches/demo/simulate", admin, nil); r.Status != 404 {
		t.Errorf("simulate with the demo off: %d %s", r.Status, r.Raw)
	}
	at := a.state().Seq
	if time.Sleep(200 * time.Millisecond); a.state().Seq != at {
		t.Error("the demo is played while it is off")
	}
	manage(t, a, 200, "PATCH", "/matches/demo", admin, fields{"shown": true})
	fan.hears(t, "live")
	a.reaches(t, at+10)

	// A new name takes a number of its own. Whoever comes back from before that still gets every
	// ball they missed.
	seen := a.state().Seq - 5
	manage(t, a, 200, "PATCH", "/matches/demo", admin, fields{"title": "Exhibition"})
	reset := a.rooms.Feed("demo").Fixture().ResetSeq
	back := joinAt(t, a, seen)
	back.has(t, 20)
	want := seen
	for _, seq := range back.got() {
		if want++; want == reset {
			want++
		}
		if seq != want {
			t.Fatalf("got %v, with %d as the change", back.got(), reset)
		}
	}
	// A restart keeps what was set.
	a.shut(t)
	again := boot(t, Config{DatabaseURL: db})
	if title := again.rooms.Feed("demo").Match().Title; title != "Exhibition" {
		t.Errorf("after a restart it is called %q", title)
	}
}

func TestQuietMatchesKeepTheConnectionAlive(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t)})
	id := manage(t, a, 201, "POST", "/matches", admin, newMatch(nil)).Settings.ID
	conn, _, err := websocket.Dial(context.Background(), "ws://"+a.Addr+"/ws?matchId="+id, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	for beats, last := 0, time.Now(); beats < 2; last = time.Now() {
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if silence := time.Since(last); silence > 8*time.Second { // a page gives up after ten
			t.Errorf("nothing came for %v", silence)
		}
		if strings.Contains(string(data), `"beat"`) {
			beats++
		}
	}
}
