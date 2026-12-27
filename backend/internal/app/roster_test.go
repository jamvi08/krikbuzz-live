package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/roster"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// These are about teams and players, their pages, and the files that the admin uploads.

type book struct {
	store.Report
	Teams  []roster.Team
	ID     string
	Player roster.Player
	Team   roster.Team
	Career store.Career
	Scores []roster.Score
	More   bool
	Photo  string
	Error  string

	Matches  []store.TeamMatch
	Results  []store.Result
	Record   store.Record
	Own      []string
	Owners   []store.Owner
	Password string
	Emailed  bool
}

func roll(t *testing.T, a *running, want int, method, path, token string, body any) (b book) {
	t.Helper()
	r := call(t, a, method, "/api"+path, token, body)
	if r.Status != want {
		t.Fatalf("%s %s: %d %s, want %d", method, path, r.Status, r.Raw, want)
	}
	if err := json.Unmarshal([]byte(r.Raw), &b); err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	return b
}

func (b *book) team(name string) roster.Team {
	for _, t := range b.Teams {
		if t.Name == name {
			return t
		}
	}
	return roster.Team{}
}

func idsOf(t cricket.Team) (ids []string) {
	for _, p := range t.Players {
		ids = append(ids, p.ID)
	}
	return ids
}

func TestEverybodyInAMatchHasAPage(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	ready := roll(t, a, 200, "GET", "/teams", "", nil)
	if len(ready.Teams) != 6 || ready.Teams[0].Name != "Konkan Kraits" && !slices.ContainsFunc(ready.Teams, func(t roster.Team) bool { return t.Name == "Konkan Kraits" }) {
		t.Fatalf("the teams to start from: %+v", ready.Teams)
	}
	for _, side := range a.rooms.Feed("demo").Match().Teams {
		team := ready.team(side.Name)
		if len(team.Players) != 11 {
			t.Fatalf("%s has %d players", side.Name, len(team.Players))
		}
		for i, p := range side.Players {
			if one := team.Players[i]; p.ID != one.ID || p.Name != one.Name || p.Role != one.Role || p.Bowls != one.Bowls {
				t.Errorf("number %d is %+v in the match and %+v in the team", i+1, p, one)
			}
		}
	}
	page := roll(t, a, 200, "GET", "/players/ishaan-velkar", "", nil)
	if page.Player.Name != "Ishaan Velkar" || page.Team.Name != "Konkan Kraits" || page.Career.Matches != 0 || page.Scores == nil || page.Player.Facts == nil {
		t.Errorf("the page: %+v", page)
	}
	roll(t, a, 404, "GET", "/players/nobody", "", nil)

	// A match with a team that nobody knows makes that team.
	made := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"scoring": "manual"}))
	first := idsOf(made.Match.Teams[0])
	known := roll(t, a, 200, "GET", "/admin/teams", admin, nil)
	if team := known.team("Team AA"); len(known.Teams) != 8 || len(team.Players) != 6 || team.Short != "AA" || team.Players[3].ID != first[3] || team.Players[3].Bowls != "pace" {
		t.Errorf("the new team: %+v", team)
	}
	// The same names again are the same people, also in other letters. A name that is new is a new player.
	other := side("aa")
	other.Name, other.Players[0].Name, other.Players[5].Name = "TEAM aa", "aa a", "Somebody New"
	again := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"teams": []cricket.Team{other, side("bb")}}))
	ids := idsOf(again.Match.Teams[0])
	if !slices.Equal(ids[:5], first[:5]) || ids[5] == first[5] || ids[5] != "somebody-new" {
		t.Errorf("players %v, before %v", ids, first)
	}
	// Whoever made up an id gets the right one. The id of a player goes with them to a side with another name.
	other.Name, other.Players[1].ID, other.Players[2].ID = "Second eleven", "ishaan-velkar", "nobody"
	for i := range other.Players[3:] {
		other.Players[i+3].ID = ids[i+3]
	}
	third := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"teams": []cricket.Team{other, side("bb")}}))
	if got := idsOf(third.Match.Teams[0]); !slices.Equal(got, ids) {
		t.Errorf("players %v, want %v", got, ids)
	}
	if known := roll(t, a, 200, "GET", "/admin/teams", admin, nil); len(known.Teams) != 8 {
		t.Errorf("there are %d teams now", len(known.Teams))
	}
	// A phone with an older page sends no ids. They stay.
	path := "/matches/" + made.Settings.ID
	kept := manage(t, a, 200, "PATCH", path, admin, fields{"teams": []cricket.Team{side("aa"), side("bb")}})
	if !slices.Equal(idsOf(kept.Match.Teams[0]), first) || kept.Settings.Version != made.Settings.Version+1 {
		t.Errorf("after a change without ids: %+v", kept.Match.Teams[0])
	}
}

func TestOnlyTheAdminChangesTeams(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	fan := signUp(t, a, "fan@example.com").Token
	signUp(t, a, "mod@example.com")
	manage(t, a, 201, "POST", "/moderators", admin, fields{"email": "mod@example.com", "matches": []string{"demo"}})
	mod := login(t, a, "mod@example.com", "secret1").Token
	good := fields{"teamId": "kav", "name": "New Player", "role": "bat"}
	for _, c := range []struct {
		method, path string
		body         any
	}{
		{"POST", "/teams", fields{"name": "Hill Kings", "short": "hil"}},
		{"PATCH", "/teams/kav", fields{"name": "Kaveri Cranes", "short": "KAV"}},
		{"PUT", "/teams/kav/photo", string(drawing(t, 100, 100))},
		{"DELETE", "/teams/kav/photo", nil},
		{"POST", "/players", good},
		{"PUT", "/players/arvind-selvam", fields{"teamId": "kav", "name": "Arvind Selvam", "role": "bat"}},
		{"PUT", "/players/arvind-selvam/photo", string(drawing(t, 100, 100))},
		{"DELETE", "/players/arvind-selvam/photo", nil},
		{"GET", "/players/arvind-selvam/scores", nil},
		{"DELETE", "/players/arvind-selvam/scores/1", nil},
		{"POST", "/files", "team,name\nKaveri Cranes,Arvind Selvam"},
		{"DELETE", "/players/arvind-selvam", nil},
		{"DELETE", "/teams/kav", nil},
	} {
		for who, token := range map[string]string{"nobody": "", "a fan": fan, "a moderator": mod} {
			want := 403
			if token == "" {
				want = 401
			}
			if r := call(t, a, c.method, "/api/admin"+c.path, token, c.body); r.Status != want {
				t.Errorf("%s %s by %s: %d %s", c.method, c.path, who, r.Status, r.Raw)
			}
		}
		if r := call(t, a, c.method, "/api/admin"+c.path, admin, c.body); r.Status != 200 && r.Status != 201 {
			t.Errorf("%s %s by the admin: %d %s", c.method, c.path, r.Status, r.Raw)
		}
	}
	for path, want := range map[string]int{"/api/admin/files/players": 403, "/api/admin/files/scores": 403, "/api/admin/teams": 200} {
		if r := call(t, a, "GET", path, mod, nil); r.Status != want {
			t.Errorf("%s by a moderator: %d", path, r.Status)
		}
	}
}

func TestTeamsAndPlayersCanBeChanged(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	made := roll(t, a, 201, "POST", "/admin/teams", admin, fields{"name": " Hill  Kings ", "short": "hil"})
	if team := made.team("Hill Kings"); made.ID != "hill-kings" || team.Short != "HIL" || team.ID != made.ID {
		t.Fatalf("made %+v", made)
	}
	roll(t, a, 409, "POST", "/admin/teams", admin, fields{"name": "hill kings", "short": "HI"})
	roll(t, a, 422, "POST", "/admin/teams", admin, fields{"name": "Nice", "short": "toolong"})
	roll(t, a, 404, "PATCH", "/admin/teams/nope", admin, fields{"name": "Nice", "short": "NI"})
	roll(t, a, 409, "PATCH", "/admin/teams/hill-kings", admin, fields{"name": "Thar Falcons", "short": "THA"})

	var ids []string
	for _, name := range []string{"Asha Rao", "Bina Sen", "Asha Rao Jr"} {
		ids = append(ids, roll(t, a, 201, "POST", "/admin/players", admin, fields{"teamId": "hill-kings", "name": name, "role": "bat"}).ID)
	}
	roll(t, a, 409, "POST", "/admin/players", admin, fields{"teamId": "hill-kings", "name": "asha rao", "role": "bat"})
	roll(t, a, 404, "POST", "/admin/players", admin, fields{"teamId": "nope", "name": "Asha Rao", "role": "bat"})
	roll(t, a, 422, "POST", "/admin/players", admin, fields{"teamId": "hill-kings", "name": "Tara", "role": "bowl"})
	// The same name in another team is somebody else, with another address.
	if twin := roll(t, a, 201, "POST", "/admin/players", admin, fields{"teamId": "kav", "name": "Asha Rao", "role": "bat"}).ID; twin == ids[0] || !strings.HasPrefix(twin, "asha-rao-") {
		t.Errorf("the other Asha Rao is %s", twin)
	}
	sorted := roll(t, a, 200, "PATCH", "/admin/teams/hill-kings", admin, fields{"name": "Hill Queens", "short": "HIQ", "order": []string{ids[2], ids[0]}})
	if team := sorted.Team; team.Name != "Hill Queens" || len(team.Players) != 3 || team.Players[0].ID != ids[2] || team.Players[1].ID != ids[0] || team.Players[2].ID != ids[1] {
		t.Errorf("in another order: %+v", team)
	}

	full := fields{"teamId": "kav", "name": "Asha R. Rao", "role": "all", "bowls": "spin", "shirt": 7, "born": "1998-04-23", "home": "Madurai", "bats": "left",
		"style": "Leg break", "about": "Line one\nLine two", "facts": []roster.Fact{{Label: "Nickname", Value: "Rocket"}}}
	roll(t, a, 200, "PUT", "/admin/players/"+ids[0], admin, full)
	page := roll(t, a, 200, "GET", "/players/"+ids[0], "", nil)
	shirt := 7
	want := roster.Player{ID: ids[0], TeamID: "kav", Name: "Asha R. Rao", Role: "all", Bowls: "spin", Shirt: &shirt, Born: "1998-04-23", Home: "Madurai", Bats: "left",
		Style: "Leg break", About: "Line one\nLine two", Facts: []roster.Fact{{Label: "Nickname", Value: "Rocket"}}}
	if got := fmt.Sprintf("%+v", page.Player); *page.Player.Shirt != 7 || page.Team.Name != "Kaveri Cranes" || got[:strings.Index(got, "Shirt")] != fmt.Sprintf("%+v", want)[:strings.Index(got, "Shirt")] || page.Player.About != want.About {
		t.Errorf("the page: %+v", page)
	}
	if team := roll(t, a, 200, "GET", "/teams", "", nil); len(team.team("Kaveri Cranes").Players) != 13 || team.team("Kaveri Cranes").Players[12].ID != ids[0] {
		t.Error("a player who changes teams comes last there")
	}
	roll(t, a, 409, "PUT", "/admin/players/"+ids[0], admin, fields{"teamId": "kav", "name": "Arvind Selvam", "role": "bat"})
	roll(t, a, 404, "PUT", "/admin/players/nobody", admin, full)

	// Whoever plays in a match is needed there.
	if no := roll(t, a, 422, "DELETE", "/admin/players/rohan-naik", admin, nil); !strings.Contains(no.Error, "Rohan Naik is in the match “Konkan Kraits vs Deccan Dynamos”") {
		t.Errorf("said %q", no.Error)
	}
	roll(t, a, 422, "DELETE", "/admin/teams/kok", admin, nil)
	roll(t, a, 200, "DELETE", "/admin/players/"+ids[1], admin, nil)
	roll(t, a, 404, "DELETE", "/admin/players/"+ids[1], admin, nil)
	if left := roll(t, a, 200, "DELETE", "/admin/teams/hill-kings", admin, nil); len(left.Teams) != 6 {
		t.Errorf("%d teams are left", len(left.Teams))
	}
	roll(t, a, 404, "GET", "/players/"+ids[2], "", nil)
}

// A player and a team get other names while they are being watched on two servers, with a five
// that has the player in it.
func TestAnotherNameInTheMiddleOfPlay(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	redisURL, _ := startRedis(t)
	cfg := Config{DatabaseURL: db, RedisURL: redisURL, BallInterval: 5 * time.Millisecond, followEvery: 10 * time.Millisecond}
	a, admin := bootWithAdmin(t, cfg)
	b := boot(t, cfg)
	who := signUp(t, a, "fan@example.com").Token
	fans := []*viewer{view(t, a, "demo", ""), view(t, b, "demo", "&since=0")}
	// Two of them open the batting, so they are in the balls of every match.
	picks := fields{"players": []string{"Ishaan Velkar", "Rohan Naik", "Yash Gokhale", "Aarush Bodhan", "Zubin Shaikh"}, "captain": "Ishaan Velkar", "vice": "Rohan Naik"}
	waitFor(t, "a five", func() bool { return call(t, a, "POST", "/api/matches/demo/five", who, picks).Status == 201 })
	waitFor(t, "a second match", func() bool { return a.state().Loop > 1 && a.state().Current().Balls > 12 })

	servers := []*running{a, b}
	name := "Ishaan Velkar"
	for n := range 6 {
		next := fmt.Sprintf("Opener %c", 'A'+n)
		roll(t, servers[n%2], 200, "PUT", "/admin/players/ishaan-velkar", admin, fields{"teamId": "kok", "name": next, "role": "bat"})
		roll(t, servers[n%2], 200, "PATCH", "/admin/teams/kok", admin, fields{"name": "Konkan " + next, "short": fmt.Sprintf("KO%c", 'A'+n)})
		for _, s := range servers {
			waitFor(t, "the new names", func() bool {
				m := s.rooms.Feed("demo").Match()
				return m.Has(next) && !m.Has(name) && m.Teams[0].Name == "Konkan "+next && m.Teams[0].ID == "kok" && m.Title == "Konkan "+next+" vs Deccan Dynamos"
			})
		}
		name = next
		at := a.state().Seq
		waitFor(t, "play to go on", func() bool { return a.state().Seq > at+10 && b.state().Seq > at+10 })
	}
	manage(t, a, 200, "PATCH", "/matches/demo", admin, fields{"shown": false})
	waitFor(t, "both to stop", func() bool { return a.shows("demo")+b.shows("demo") == 0 && a.state().Seq == b.state().Seq })
	for _, fan := range fans {
		fan.sees(t, a.state())
	}
	left := func(where string) int {
		return sql(t, db, `select count(*) from balls where 'Ishaan Velkar' in (batter, non_striker, bowler, wicket_player, wicket_fielder) and `+where)
	}
	if n := left(fmt.Sprint("loop > ", a.state().Loop-store.ReplayLoops)); n != 0 {
		t.Errorf("%d balls still have the old name", n)
	}
	if n := sql(t, db, `select count(*) from fives where points is null and 'Ishaan Velkar' = any(players)`); n != 0 {
		t.Error("the five that is being played still has the old name")
	}
	// The scoreboards of the matches that ended know the player by the page, whatever the name was.
	if n, loops := sql(t, db, `select count(*) from scores where player_id = 'ishaan-velkar'`), sql(t, db, `select max(loop) from balls`); n < loops-1 {
		t.Errorf("%d scores of %d matches", n, loops)
	}

	// Two people in one match cannot have the same name.
	if no := roll(t, a, 422, "PUT", "/admin/players/rohan-naik", admin, fields{"teamId": "kav", "name": name, "role": "bat"}); !strings.Contains(no.Error, "is in this match twice") {
		t.Errorf("said %q", no.Error)
	}
	if page := roll(t, a, 200, "GET", "/players/rohan-naik", "", nil); page.Player.Name != "Rohan Naik" || page.Player.TeamID != "kok" {
		t.Errorf("after a change that was refused: %+v", page.Player)
	}
}

func TestWhatAPlayerDid(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	a, admin := bootWithAdmin(t, Config{DatabaseURL: db, BallInterval: slow})
	made := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"scoring": "manual", "overs": 1}))
	id, path := made.Settings.ID, "/matches/"+made.Settings.ID
	who := map[string]string{}
	for _, team := range made.Match.Teams {
		for _, p := range team.Players {
			who[p.Name] = p.ID
		}
	}
	now := manage(t, a, 200, "POST", path+"/phase", admin, fields{"phase": "live"})
	score := func(bowler string, runs int, wicket any) {
		t.Helper()
		now = manage(t, a, 201, "POST", path+"/ball", admin, fields{"seq": now.State.Seq, "play": fields{"bowler": bowler, "runs": runs, "wicket": wicket}})
	}
	page := func(name string) book { t.Helper(); return roll(t, a, 200, "GET", "/players/"+who[name], "", nil) }
	for _, runs := range []int{4, 6, 1, 1} {
		score("BB E", runs, nil)
	}
	score("BB E", 0, fields{"kind": "caught", "player": "AA A", "fielder": "BB C"})
	score("BB E", 0, nil)
	for _, runs := range []int{6, 6} {
		if p := page("AA A"); p.Career.Matches != 0 || len(p.Scores) != 0 {
			t.Fatalf("the match is still on, but there is %+v", p)
		}
		score("AA F", runs, nil)
	}
	score("AA F", 2, nil)
	if now.State.Result != "Team BB won by 5 wickets" {
		t.Fatalf("the result is %q", now.State.Result)
	}
	batter := page("AA A")
	if len(batter.Scores) != 1 {
		t.Fatalf("scores: %+v", batter.Scores)
	}
	s := batter.Scores[0]
	if *s.Runs != 11 || *s.Balls != 4 || s.Fours != 1 || s.Sixes != 1 || s.Out != "caught" || s.Bowled != nil || s.Title != "Final" || s.Against != "Team BB" ||
		s.Result != string(now.State.Result) || string(s.MatchID) != id || time.Since(at(t, s.At)) > time.Minute {
		t.Errorf("the batter: %+v", s)
	}
	if c := batter.Career; c.Matches != 1 || c.Innings != 1 || c.NotOut != 0 || c.Runs != 11 || c.Best != 11 || !c.BestOut || c.Counted != 11 || c.Faced != 4 {
		t.Errorf("the career of the batter: %+v", c)
	}
	if p := page("BB E"); *p.Scores[0].Bowled != 6 || p.Career.Wickets != 1 || p.Career.Conceded != 12 || p.Career.BestWickets != 1 || p.Career.BestConceded != 12 || p.Career.Spells != 1 || p.Scores[0].Runs != nil {
		t.Errorf("the bowler: %+v", p)
	}
	if p := page("BB C"); p.Career.Catches != 1 || p.Career.Innings != 0 {
		t.Errorf("the fielder: %+v", p.Career)
	}
	if p := page("BB A"); p.Career.NotOut != 1 || p.Career.Best != 14 || p.Career.BestOut {
		t.Errorf("not out: %+v", p.Career)
	}

	// The last ball is taken back, so the match is not over after all. Then it is ended by hand.
	now = manage(t, a, 200, "POST", path+"/undo", admin, fields{"seq": now.State.Seq})
	if p := page("AA A"); p.Career.Matches != 0 {
		t.Errorf("after undoing the end: %+v", p.Career)
	}
	manage(t, a, 200, "POST", path+"/phase", admin, fields{"phase": "finished"})
	if p := page("BB A"); p.Career.Matches != 1 || p.Career.Runs != 12 || p.Scores[0].Result != "" {
		t.Errorf("after ending it early: %+v", p)
	}
	manage(t, a, 200, "PATCH", path, admin, fields{"title": "The Cup"})
	if p := page("BB A"); p.Career.Matches != 1 || p.Scores[0].Title != "The Cup" {
		t.Errorf("after another title: %+v", p.Scores)
	}
	now = manage(t, a, 200, "POST", path+"/phase", admin, fields{"phase": "live"})
	if p := page("BB A"); p.Career.Matches != 0 {
		t.Errorf("after carrying on: %+v", p.Career)
	}
	score("AA F", 2, nil)
	if p := page("BB A"); p.Career.Matches != 1 || p.Career.Runs != 14 {
		t.Errorf("after the real end: %+v", p.Career)
	}

	// What was not written down, by an older server, is found when a new one starts.
	run(t, db, `delete from scores`)
	b := boot(t, Config{DatabaseURL: db, BallInterval: slow})
	waitFor(t, "the scores to be back", func() bool { return sql(t, db, `select count(*) from scores where match_id = '`+id+`'`) == 12 })
	if p := roll(t, b, 200, "GET", "/players/"+who["BB A"], "", nil); p.Career.Runs != 14 || p.Scores[0].At != page("BB A").Scores[0].At {
		t.Errorf("found again: %+v", p)
	}
	manage(t, a, 200, "DELETE", path, admin, nil)
	if p := page("BB A"); p.Career.Matches != 0 {
		t.Errorf("after deleting the match: %+v", p.Career)
	}
}

func at(t *testing.T, text string) time.Time {
	t.Helper()
	when, err := time.Parse(time.RFC3339, text)
	if err != nil {
		t.Error(err)
	}
	return when
}

func run(t *testing.T, db, command string) {
	t.Helper()
	conn, err := pgx.Connect(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(context.Background())
	if _, err := conn.Exec(context.Background(), command); err != nil {
		t.Fatal(err)
	}
}

// Matches from before there were pages get them when a new server starts, while an old one is
// still bowling, and nobody loses a ball.
func TestMatchesFromBeforeGetPages(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	redisURL, _ := startRedis(t)
	cfg := Config{DatabaseURL: db, RedisURL: redisURL, BallInterval: 5 * time.Millisecond, followEvery: 10 * time.Millisecond}
	a := boot(t, cfg)
	waitFor(t, "a third match", func() bool { return a.state().Loop > 2 })
	run(t, db, `delete from scores`)
	run(t, db, `update matches set version = version + 1, teams = (
	  select jsonb_agg(jsonb_set(t, '{players}', (select jsonb_agg(p - 'id' order by i) from jsonb_array_elements(t->'players') with ordinality as x(p, i))) order by n)
	  from jsonb_array_elements(teams) with ordinality as y(t, n))`)
	waitFor(t, "a match without pages", func() bool { return a.rooms.Feed("demo").Match().Teams[0].Players[0].ID == "" })
	fan := view(t, a, "demo", "")
	b := boot(t, cfg)
	if id := b.rooms.Feed("demo").Match().Teams[0].Players[0].ID; id != "ishaan-velkar" {
		t.Errorf("the first player has the page %q", id)
	}
	waitFor(t, "the matches before to be found", func() bool { return sql(t, db, `select count(distinct loop) from scores where loop <= 2`) == 2 })
	waitFor(t, "the other server to know", func() bool { return a.rooms.Feed("demo").Match().Teams[0].Players[0].ID == "ishaan-velkar" })
	at := a.state().Seq
	waitFor(t, "play to go on", func() bool { return a.state().Seq > at+20 })
	fan.sees(t, a.state())
}

func TestOlderScoresPageByPage(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	file := "date,player,match,runs,balls\n"
	for i := range 45 {
		file += fmt.Sprintf("2025-01-%02d,Arvind Selvam,Match %d,%d,\n", i/2+1, i, i)
	}
	if done := roll(t, a, 200, "POST", "/admin/files?save=1", admin, file); done.Added != 45 || !done.Saved {
		t.Fatalf("uploaded: %+v", done.Report)
	}
	page := roll(t, a, 200, "GET", "/players/arvind-selvam", "", nil)
	seen, pages := page.Scores, 1
	for ; page.More; pages++ {
		page = roll(t, a, 200, "GET", fmt.Sprintf("/players/arvind-selvam/scores?before=%d", seen[len(seen)-1].ID), "", nil)
		seen = append(seen, page.Scores...)
	}
	if len(seen) != 45 || pages != 3 {
		t.Fatalf("%d scores on %d pages", len(seen), pages)
	}
	for i, s := range seen {
		if want := 44 - i; *s.Runs != want || s.Balls != nil {
			t.Errorf("number %d has %d runs, want %d", i, *s.Runs, want)
		}
	}
	for _, before := range []string{"", "0", "x", "-1"} {
		roll(t, a, 400, "GET", "/players/arvind-selvam/scores?before="+before, "", nil)
	}
}

func TestUploadedFiles(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	a, admin := bootWithAdmin(t, Config{DatabaseURL: db, BallInterval: slow})
	send := func(want int, save bool, file string) book {
		t.Helper()
		path := "/admin/files"
		if save {
			path += "?save=1"
		}
		return roll(t, a, want, "POST", path, admin, file)
	}
	const players = "Team,Name,Role,Bowls,Shirt,Nickname\nKaveri Cranes,arvind selvam,,,7,Rocket\nHill Kings,Asha Rao,bowler,Right-arm fast,,\nHill Kings,Bina Sen,wk,,,\nThar Falcons,Udai Rathore,,,,\n"
	look := send(200, false, players)
	if r := look.Report; r.Kind != "players" || r.Lines != 4 || r.Added != 2 || r.Changed != 1 || r.Same != 1 || !slices.Equal(r.NewTeams, []string{"Hill Kings"}) ||
		!slices.Equal(r.Extra, []string{"Nickname"}) || len(r.Problems) != 0 || r.Saved {
		t.Errorf("before saving: %+v", r)
	}
	if n := sql(t, db, `select count(*) from teams`); n != 6 {
		t.Error("only looking has saved something")
	}
	if done := send(200, true, players); !done.Saved || done.Added != 2 {
		t.Errorf("saved: %+v", done.Report)
	}
	one := roll(t, a, 200, "GET", "/players/arvind-selvam", "", nil).Player
	if one.Name != "Arvind Selvam" || *one.Shirt != 7 || one.Role != "bat" || len(one.Facts) != 1 || one.Facts[0].Value != "Rocket" {
		t.Errorf("after the file: %+v", one)
	}
	if two := roll(t, a, 200, "GET", "/players/asha-rao", "", nil); two.Player.Bowls != "pace" || two.Player.Style != "Right-arm fast" || two.Team.Short != "HK" {
		t.Errorf("a new player: %+v", two)
	}
	if again := send(200, true, players); again.Same != 4 || again.Added+again.Changed+len(again.NewTeams) != 0 {
		t.Errorf("the same file again: %+v", again.Report)
	}
	send(200, true, "team,name,shirt,nickname\nKaveri Cranes,Arvind Selvam,-,-")
	if one := roll(t, a, 200, "GET", "/players/arvind-selvam", "", nil).Player; one.Shirt != nil || len(one.Facts) != 0 {
		t.Errorf("a dash takes it away: %+v", one)
	}

	// One mistake, and nothing of the file is saved.
	bad := send(200, true, "team,name,role\nHill Kings,Chitra Das,bat\nHill Kings,Dev Rana,bowler\nHill Kings,Esha Pal,\nhill kings,CHITRA das,bat\nHill Kings,Farah Ali,coach\nNice Team {},Gita,bat")
	var said []string
	for _, p := range bad.Problems {
		said = append(said, fmt.Sprintf("%d %s", p.Line, p.Text))
	}
	want := []string{"3 Choose pace or spin for Dev Rana.", "4 Esha Pal is new, so the role is needed: batter, wicket-keeper, all-rounder or bowler.", "5 CHITRA das is already in line 2.",
		"6 The role “coach” is not one of: batter, wicket-keeper, all-rounder, bowler.", "7 Give the team a name of up to 40 characters."}
	if bad.Saved || !slices.Equal(said, want) {
		t.Errorf("problems\n%q\nwant\n%q", said, want)
	}
	if n := sql(t, db, `select count(*) from players where name = 'Chitra Das'`); n != 0 {
		t.Error("a file with a mistake was saved")
	}
	if no := send(422, true, "hello"); !strings.Contains(no.Error, "has to name the columns") {
		t.Errorf("said %q", no.Error)
	}

	const scores = "date,player,team,match,runs,balls,fours,out,overs,conceded,wickets\n" +
		"2025-11-30,Asha Rao,,Cup,105*,60,10,,4,20,3\n2025-12-01,Asha Rao,Hill Kings,Cup,50,,2,b Rao,,,\n2025-12-02,asha rao,,Final,,,,,4,30,3\n2025-12-03,Asha Rao,,Fun,0,1,,yes,,,\n"
	if done := send(200, true, scores); done.Kind != "scores" || done.Added != 4 || !done.Saved {
		t.Errorf("scores: %+v", done.Report)
	}
	page := roll(t, a, 200, "GET", "/players/asha-rao", "", nil)
	c := page.Career
	if c != (store.Career{Matches: 4, Innings: 3, NotOut: 1, Runs: 155, Best: 105, BestOut: false, Fifties: 1, Hundreds: 1, Fours: 12, Counted: 105, Faced: 61,
		Bowled: 48, Spells: 2, Conceded: 50, Wickets: 6, BestWickets: 3, BestConceded: 20}) {
		t.Errorf("the career: %+v", c)
	}
	if s := page.Scores; len(s) != 4 || s[0].Title != "Fun" || s[3].At != "2025-11-30T12:00:00Z" || s[3].MatchID != "" || s[2].Out != "bowled" {
		t.Errorf("the scores: %+v", s)
	}
	fixed := send(200, true, strings.ReplaceAll(strings.Replace(scores, "105*,60", "106*,60", 1), "Fun", "fun"))
	if fixed.Changed != 1 || fixed.Same != 3 || fixed.Added != 0 {
		t.Errorf("with a correction: %+v", fixed.Report)
	}
	send(200, true, "team,name,role\nThar Falcons,Asha Rao,bat")
	who := send(200, false, "date,player,match,team\n2025-01-01,Asha Rao,Cup,\n2025-01-01,Nobody,Cup,\n2025-01-01,Bina Sen,Cup,Thar Falcons\n2025-01-01,Bina Sen,Cup,\n2025-01-01,Bina Sen,cup,")
	said = nil
	for _, p := range who.Problems {
		said = append(said, fmt.Sprintf("%d %s", p.Line, p.Text))
	}
	if want := []string{"2 There is more than one Asha Rao. Say which team in a column “team”.", "3 There is no player called Nobody. Add the player first.",
		"4 There is no Bina Sen in Thar Falcons. Add the player first.", "6 This is the same match of Bina Sen as in line 5."}; !slices.Equal(said, want) {
		t.Errorf("problems\n%q\nwant\n%q", said, want)
	}

	// What can be downloaded can be uploaded, and changes nothing.
	for kind, lines := range map[string]int{"players": 69, "scores": 4} {
		req, _ := http.NewRequest("GET", "http://"+a.Addr+"/api/admin/files/"+kind, nil)
		req.Header.Set("Authorization", "Bearer "+admin)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		file, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if back := send(200, false, string(file)); back.Kind != kind || back.Lines != lines || back.Same != back.Lines || len(back.Problems) > 0 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/csv") {
			t.Errorf("%s came back as %+v", kind, back.Report)
		}
	}

	// A score from a file can be removed, one of our own matches cannot.
	list := roll(t, a, 200, "GET", "/admin/players/asha-rao/scores", admin, nil).Scores
	if left := roll(t, a, 200, "DELETE", fmt.Sprintf("/admin/players/asha-rao/scores/%d", list[0].ID), admin, nil).Scores; len(list) != 4 || len(left) != 3 {
		t.Errorf("%d scores, then %d", len(list), len(left))
	}
}

func drawing(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	img.Set(5, 5, color.NRGBA{200, 0, 0, 255}) // the rest can be seen through
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestPhotos(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	a, admin := bootWithAdmin(t, Config{DatabaseURL: db, BallInterval: slow})
	b := boot(t, Config{DatabaseURL: db, BallInterval: slow})
	fetch := func(on *running, id string) (*http.Response, []byte) {
		res, err := http.Get("http://" + on.Addr + "/api/photos/" + id + ".jpg")
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, _ := io.ReadAll(res.Body)
		return res, data
	}
	id := roll(t, a, 200, "PUT", "/admin/players/rohan-naik/photo", admin, string(drawing(t, 300, 200))).Photo
	if page := roll(t, b, 200, "GET", "/players/rohan-naik", "", nil); page.Player.Photo != id || id == "" {
		t.Errorf("the page has the photo %q, want %q", page.Player.Photo, id)
	}
	res, data := fetch(b, id)
	img, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil || res.Header.Get("Content-Type") != "image/jpeg" || !strings.Contains(res.Header.Get("Cache-Control"), "immutable") || res.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("%v, sent with %v", err, res.Header)
	}
	if r, _, _, _ := img.At(250, 150).RGBA(); img.Bounds().Dx() != 300 || r>>8 < 250 {
		t.Errorf("%v wide, and what could be seen through has %d red", img.Bounds(), r>>8)
	}
	// Details are saved without a word about the photo, which stays.
	roll(t, a, 200, "PUT", "/admin/players/rohan-naik", admin, fields{"teamId": "kok", "name": "Rohan Naik", "role": "bat", "photo": "something"})
	roll(t, a, 200, "PUT", "/admin/teams/kok/photo", admin, string(drawing(t, 300, 200)))
	if page := roll(t, a, 200, "GET", "/players/rohan-naik", "", nil); page.Player.Photo != id || page.Team.Photo != id {
		t.Errorf("the photos: %q and %q", page.Player.Photo, page.Team.Photo)
	}

	for name, c := range map[string]struct {
		body   string
		status int
	}{
		"text": {"hello", 422}, "nothing": {"", 422}, "a drawing in code": {`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`, 422},
		"tiny": {string(drawing(t, 20, 20)), 422}, "huge": {string(drawing(t, 5000, 100)), 422}, "damaged": {string(drawing(t, 300, 200)[:200]), 422}, "too many bytes": {strings.Repeat("x", 700<<10), 413},
	} {
		if r := call(t, a, "PUT", "/api/admin/players/rohan-naik/photo", admin, c.body); r.Status != c.status || r.Error == "" {
			t.Errorf("%s: %d %s", name, r.Status, r.Raw)
		}
	}
	roll(t, a, 404, "PUT", "/admin/players/nobody/photo", admin, string(drawing(t, 100, 100)))

	// A picture that nobody has any more is gone.
	roll(t, a, 200, "DELETE", "/admin/players/rohan-naik/photo", admin, nil)
	if res, _ := fetch(a, id); res.StatusCode != 200 {
		t.Error("the team still has it")
	}
	roll(t, a, 200, "DELETE", "/admin/teams/kok/photo", admin, nil)
	if res, _ := fetch(a, id); res.StatusCode != 404 || sql(t, db, `select count(*) from photos`) != 0 {
		t.Error("the picture is still there")
	}
	for _, name := range []string{"x", "..%2f..%2fetc", ""} {
		if res, _ := fetch(a, name); res.StatusCode != 404 {
			t.Errorf("%q: %d", name, res.StatusCode)
		}
	}
}
