package app

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/roster"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// These are about the owners of teams, and what they can do.

func TestOwnersLookAfterTheirOwnTeam(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	if no := roll(t, a, 400, "POST", "/admin/teams/kav/owners", admin, fields{"email": "own@example.com"}); !strings.Contains(no.Error, "Enter a name") {
		t.Errorf("said %q", no.Error)
	}
	roll(t, a, 404, "POST", "/admin/teams/nope/owners", admin, fields{"email": "own@example.com", "name": "Olga"})
	hired := roll(t, a, 201, "POST", "/admin/teams/kav/owners", admin, fields{"email": "Own@example.com", "name": "Olga"})
	if len(hired.Owners) != 1 || hired.Owners[0].Email != "own@example.com" || len(hired.Password) != 12 || hired.Emailed {
		t.Fatalf("hired: %+v", hired)
	}
	in := login(t, a, "own@example.com", hired.Password)
	owner := in.Token
	if in.User.Role != store.RoleOwner {
		t.Fatalf("the role is %q", in.User.Role)
	}
	if mine := roll(t, a, 200, "GET", "/admin/teams", owner, nil); !slices.Equal(mine.Own, []string{"kav"}) || len(mine.Teams) != 6 {
		t.Errorf("own teams: %v", mine.Own)
	}
	if all := roll(t, a, 200, "GET", "/admin/teams", admin, nil); all.Own != nil {
		t.Errorf("the admin has %v", all.Own)
	}

	made := roll(t, a, 201, "POST", "/admin/players", owner, fields{"teamId": "kav", "name": "Asha Rao", "role": "bat"})
	who := made.ID
	kav := fields{"name": "Kaveri Cranes", "short": "KAV"}
	arvind := fields{"teamId": "kav", "name": "Arvind Selvam", "role": "bat"}
	for _, c := range []struct {
		method, path string
		body         any
		want         int
	}{
		{"PATCH", "/teams/kav", kav, 200},
		{"PUT", "/teams/kav/photo", string(drawing(t, 100, 100)), 200},
		{"DELETE", "/teams/kav/photo", nil, 200},
		{"PUT", "/players/arvind-selvam", arvind, 200},
		{"PUT", "/players/arvind-selvam/photo", string(drawing(t, 100, 100)), 200},
		{"DELETE", "/players/arvind-selvam/photo", nil, 200},
		{"DELETE", "/players/" + who, nil, 200},
		{"GET", "/matches", nil, 200},

		{"PATCH", "/teams/dec", fields{"name": "Mine Now", "short": "MIN"}, 403},
		{"PATCH", "/teams/nope", kav, 403},
		{"PUT", "/teams/dec/photo", string(drawing(t, 100, 100)), 403},
		{"DELETE", "/teams/dec/photo", nil, 403},
		{"POST", "/teams/dec/lineup", fields{"match": "demo"}, 403},
		{"POST", "/players", fields{"teamId": "dec", "name": "Asha Rao", "role": "bat"}, 403},
		{"PUT", "/players/aarush-bodhan", fields{"teamId": "kav", "name": "Aarush Bodhan", "role": "bat"}, 403},
		{"PUT", "/players/aarush-bodhan/photo", string(drawing(t, 100, 100)), 403},
		{"DELETE", "/players/aarush-bodhan", nil, 403},
		{"DELETE", "/players/nobody", nil, 403},
		{"PUT", "/players/arvind-selvam", fields{"teamId": "dec", "name": "Arvind Selvam", "role": "bat"}, 422},

		{"POST", "/teams", fields{"name": "Hill Kings", "short": "HIL"}, 403},
		{"DELETE", "/teams/kav", nil, 403},
		{"GET", "/teams/kav/owners", nil, 403},
		{"POST", "/teams/kav/owners", fields{"email": "friend@example.com", "name": "Friend"}, 403},
		{"DELETE", "/teams/kav/owners/" + in.User.ID, nil, 403},
		{"GET", "/players/arvind-selvam/scores", nil, 403},
		{"DELETE", "/players/arvind-selvam/scores/1", nil, 403},
		{"GET", "/files/players", nil, 403},
		{"POST", "/files?save=1", "team,name,role\nKaveri Cranes,Asha Rao,bat", 403},
		{"POST", "/matches", newMatch(nil), 403},
		{"GET", "/matches/demo", nil, 403},
		{"PATCH", "/matches/demo", fields{"title": "Mine"}, 403},
		{"GET", "/moderators", nil, 403},
	} {
		if r := call(t, a, c.method, "/api/admin"+c.path, owner, c.body); r.Status != c.want {
			t.Errorf("%s %s by the owner: %d %s, want %d", c.method, c.path, r.Status, r.Raw, c.want)
		}
	}
	if r := call(t, a, "GET", "/api/admin/matches", owner, nil); strings.TrimSpace(r.Raw) != `{"matches":[]}` {
		t.Errorf("the owner sees %s", r.Raw)
	}
	if r := call(t, a, "POST", "/api/matches/demo/simulate", owner, fields{}); r.Status != 403 {
		t.Errorf("simulate by an owner: %d", r.Status)
	}

	// Taking the team away works at once.
	roll(t, a, 404, "DELETE", "/admin/teams/dec/owners/"+in.User.ID, admin, nil)
	if left := roll(t, a, 200, "DELETE", "/admin/teams/kav/owners/"+in.User.ID, admin, nil); len(left.Owners) != 0 {
		t.Errorf("left: %v", left.Owners)
	}
	if r := call(t, a, "PATCH", "/api/admin/teams/kav", owner, kav); r.Status != 403 {
		t.Errorf("after losing the team: %d", r.Status)
	}
	if me := call(t, a, "GET", "/api/auth/me", owner, nil); me.User.Role != store.RoleFan {
		t.Errorf("without a team they are %q", me.User.Role)
	}
}

func TestOneRoleDoesNotTakeTheOtherAway(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	user := signUp(t, a, "both@example.com")
	is := func(want string) {
		t.Helper()
		if me := call(t, a, "GET", "/api/auth/me", user.Token, nil); me.User.Role != want {
			t.Errorf("they are %q, want %q", me.User.Role, want)
		}
	}
	can := func(path string, want int) {
		t.Helper()
		body := fields{"name": "Kaveri Cranes", "short": "KAV"}
		if strings.Contains(path, "matches") {
			body = fields{"note": "Hello"}
		}
		if r := call(t, a, "PATCH", "/api/admin"+path, user.Token, body); r.Status != want {
			t.Errorf("%s: %d %s, want %d", path, r.Status, r.Raw, want)
		}
	}
	mail := fields{"email": "both@example.com"}
	if done := roll(t, a, 201, "POST", "/admin/teams/kav/owners", admin, mail); done.Password != "" || len(done.Owners) != 1 {
		t.Errorf("an account that was there: %+v", done)
	}
	is("owner")
	roll(t, a, 201, "POST", "/admin/teams/kav/owners", admin, mail) // again changes nothing
	manage(t, a, 201, "POST", "/moderators", admin, fields{"email": "both@example.com", "matches": []string{"demo"}})
	is("moderator")
	can("/teams/kav", 200)
	can("/matches/demo", 200)
	if r := call(t, a, "POST", "/api/admin/moderators", admin, mail); r.Status != 409 || !strings.Contains(r.Raw, "is a moderator already") {
		t.Errorf("twice a moderator: %d %s", r.Status, r.Raw)
	}
	manage(t, a, 200, "DELETE", "/moderators/"+user.User.ID, admin, nil)
	is("owner")
	can("/teams/kav", 200)
	can("/matches/demo", 403)

	// The other way round, and then the team is gone.
	manage(t, a, 201, "POST", "/moderators", admin, fields{"email": "both@example.com", "matches": []string{"demo"}})
	made := roll(t, a, 201, "POST", "/admin/teams", admin, fields{"name": "Hill Kings", "short": "HIL"})
	roll(t, a, 201, "POST", "/admin/teams/"+made.ID+"/owners", admin, mail)
	is("moderator")
	roll(t, a, 200, "DELETE", "/admin/teams/kav/owners/"+user.User.ID, admin, nil)
	manage(t, a, 200, "DELETE", "/moderators/"+user.User.ID, admin, nil)
	is("owner")
	roll(t, a, 200, "DELETE", "/admin/teams/"+made.ID, admin, nil)
	is("fan")

	if r := call(t, a, "POST", "/api/admin/teams/kav/owners", admin, fields{"email": adminEmail}); r.Status != 409 {
		t.Errorf("the admin as an owner: %d %s", r.Status, r.Raw)
	}
}

func TestTheDetailsOfATeam(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: 5 * time.Millisecond})
	page := roll(t, a, 200, "GET", "/teams/kav", "", nil)
	if d := page.Team.Details; page.Team.Name != "Kaveri Cranes" || d == nil || d.Facts == nil || len(page.Team.Players) != 11 || page.Matches == nil || page.Results == nil {
		t.Errorf("the page: %+v", page)
	}
	roll(t, a, 404, "GET", "/teams/nope", "", nil)
	edit := func(want int, details fields) book {
		t.Helper()
		return roll(t, a, want, "PATCH", "/admin/teams/kav", admin, fields{"name": "Kaveri Cranes", "short": "KAV", "details": details})
	}
	good := fields{"about": " Born by the river.\nFearless. ", "ground": "Delta  Oval", "city": "Thanjavur", "coach": "R. Iyer", "founded": 2009, "captain": "karthik-thevan",
		"facts": []roster.Fact{{Label: "Colours", Value: "Blue and white"}, {}}}
	d := edit(200, good).Team.Details
	if d.About != "Born by the river.\nFearless." || d.Ground != "Delta Oval" || d.City != "Thanjavur" || d.Coach != "R. Iyer" || *d.Founded != 2009 || d.Captain != "karthik-thevan" || len(d.Facts) != 1 {
		t.Errorf("saved %+v", d)
	}
	for _, bad := range []fields{{"captain": "ishaan-velkar"}, {"captain": "nobody"}, {"founded": 1200}, {"founded": 2999}, {"about": strings.Repeat("a", 1001)},
		{"city": strings.Repeat("a", 61)}, {"facts": []roster.Fact{{Value: "Blue"}}}} {
		if no := edit(422, bad); no.Error == "" {
			t.Errorf("%v: no reason", bad)
		}
	}
	// Without details they stay, and so does the captain, as long as they are in the team.
	kept := roll(t, a, 200, "PATCH", "/admin/teams/kav", admin, fields{"name": "Kaveri Cranes", "short": "KAV"})
	if kept.Team.Details.City != "Thanjavur" || kept.Team.Details.Captain != "karthik-thevan" {
		t.Errorf("after a change without details: %+v", kept.Team.Details)
	}
	roll(t, a, 200, "PUT", "/admin/players/karthik-thevan", admin, fields{"teamId": "tha", "name": "Karthik Thevan", "role": "wk"})
	if left := roll(t, a, 200, "GET", "/teams/kav", "", nil); left.Team.Details.Captain != "" || len(left.Team.Players) != 10 {
		t.Errorf("the captain has left: %+v", left.Team.Details)
	}
	// The other list stays short.
	if r := call(t, a, "GET", "/api/teams", "", nil); strings.Contains(r.Raw, "Thanjavur") {
		t.Error("the list of all teams has the details")
	}

	// What they play, and what they have played.
	waitFor(t, "two matches to end", func() bool { return a.state().Loop > 3 })
	one, other := roll(t, a, 200, "GET", "/teams/kok", "", nil), roll(t, a, 200, "GET", "/teams/dec", "", nil)
	if len(one.Matches) != 1 || one.Matches[0].ID != "demo" || one.Matches[0].Phase != "live" || one.Matches[0].Players[0] != "ishaan-velkar" || other.Matches[0].Players[0] != "aarush-bodhan" {
		t.Errorf("matches: %+v", one.Matches)
	}
	if r := one.Record; r.Played < 2 || r.Won+r.Lost > r.Played || len(one.Results) < 2 || one.Results[0].Against != "Deccan Dynamos" {
		t.Errorf("results: %+v %+v", r, one.Results)
	}
	won := 0
	for _, r := range one.Results {
		if strings.HasPrefix(r.Result, "Konkan Kraits won") {
			won++
		}
	}
	if len(one.Results) == one.Record.Played && won != one.Record.Won {
		t.Errorf("won %d of %+v", one.Record.Won, one.Results)
	}
}

func TestWhoPlays(t *testing.T) {
	t.Parallel()
	a, admin := bootWithAdmin(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	hired := roll(t, a, 201, "POST", "/admin/teams/kav/owners", admin, fields{"email": "own@example.com", "name": "Olga"})
	owner := login(t, a, "own@example.com", hired.Password).Token
	team := roll(t, a, 200, "GET", "/teams/kav", "", nil).Team
	eleven := team.IDs()
	for _, p := range team.Players {
		if !p.Playing {
			t.Errorf("%s does not play", p.Name)
		}
	}
	extra := roll(t, a, 201, "POST", "/admin/players", owner, fields{"teamId": "kav", "name": "Asha Rao", "role": "bowl", "bowls": "pace"})
	twelfth := extra.ID
	if last := extra.Team.Players[11]; last.ID != twelfth || last.Playing {
		t.Errorf("number twelve: %+v", last)
	}
	edit := func(want int, more fields) book {
		t.Helper()
		body := fields{"name": "Kaveri Cranes", "short": "KAV"}
		for k, v := range more {
			body[k] = v
		}
		return roll(t, a, want, "PATCH", "/admin/teams/kav", owner, body)
	}
	if no := edit(422, fields{"playing": append(slices.Clone(eleven), twelfth)}); !strings.Contains(no.Error, "Eleven can play") {
		t.Errorf("twelve: %q", no.Error)
	}
	// Somebody new opens the batting, and the first one is on the bench. Those of other teams do not count.
	next := append([]string{twelfth}, eleven[1:]...)
	now := edit(200, fields{"playing": append(slices.Clone(next), "ishaan-velkar"), "order": append(slices.Clone(next), eleven[0])})
	for i, p := range now.Team.Players {
		if p.Playing != (i < 11) || i < 11 && p.ID != next[i] {
			t.Errorf("number %d: %+v", i+1, p)
		}
	}
	if kok := roll(t, a, 200, "GET", "/teams/kok", "", nil); !kok.Team.Players[0].Playing {
		t.Error("a player of another team was changed")
	}

	// A match that is coming up. Players come and go until it starts.
	var sides []cricket.Team
	for _, id := range []string{"tha", "kav"} {
		from := roll(t, a, 200, "GET", "/teams/"+id, "", nil).Team
		s := cricket.Team{ID: id, Name: from.Name, Short: from.Short}
		for _, p := range from.Players {
			if p.ID != twelfth {
				s.Players = append(s.Players, cricket.Player{ID: p.ID, Name: p.Name, Role: p.Role, Bowls: p.Bowls})
			}
		}
		sides = append(sides, s)
	}
	made := manage(t, a, 201, "POST", "/matches", admin, newMatch(fields{"teams": sides, "scoring": "manual"}))
	id := made.Settings.ID
	lineup := fields{"match": id}
	page := roll(t, a, 200, "GET", "/teams/kav", "", nil)
	if len(page.Matches) != 1 || page.Matches[0].Phase != "upcoming" || !slices.Contains(page.Matches[0].Players, eleven[0]) {
		t.Fatalf("coming up: %+v", page.Matches)
	}
	set := roll(t, a, 200, "POST", "/admin/teams/kav/lineup", owner, lineup)
	after := manage(t, a, 200, "GET", "/matches/"+id, admin, nil).Match
	if !slices.Equal(set.Matches[0].Players, next) || !slices.Equal(idsOf(after.Teams[1]), next) || !slices.Equal(idsOf(after.Teams[0]), idsOf(sides[0])) {
		t.Errorf("the line-up: %v", set.Matches[0].Players)
	}
	if again := roll(t, a, 200, "POST", "/admin/teams/kav/lineup", owner, lineup); !slices.Equal(again.Matches[0].Players, next) {
		t.Error("the same again is not the same")
	}
	// An eleven that cannot play a match can be put together, but not sent to one.
	edit(200, fields{"playing": next[:4]})
	if no := roll(t, a, 422, "POST", "/admin/teams/kav/lineup", owner, lineup); !strings.Contains(no.Error, "needs 5 to 11 players") {
		t.Errorf("four players: %q", no.Error)
	}
	edit(200, fields{"playing": next})
	roll(t, a, 404, "POST", "/admin/teams/kav/lineup", owner, fields{"match": "demo"}) // they do not play there
	roll(t, a, 404, "POST", "/admin/teams/kav/lineup", owner, fields{"match": "nope"})

	manage(t, a, 200, "PATCH", "/matches/"+id, admin, fields{"shown": false})
	if hidden := roll(t, a, 200, "GET", "/teams/kav", "", nil); len(hidden.Matches) != 0 {
		t.Error("a match that nobody may see is on the page")
	}
	roll(t, a, 404, "POST", "/admin/teams/kav/lineup", owner, lineup)
	manage(t, a, 200, "PATCH", "/matches/"+id, admin, fields{"shown": true})
	manage(t, a, 200, "POST", "/matches/"+id+"/phase", admin, fields{"phase": "live"})
	if no := roll(t, a, 422, "POST", "/admin/teams/kav/lineup", owner, lineup); !strings.Contains(no.Error, "has started") {
		t.Errorf("after the start: %q", no.Error)
	}
	if no := roll(t, a, 422, "DELETE", "/admin/players/"+twelfth, owner, nil); !strings.Contains(no.Error, "can be changed, but not deleted") {
		t.Errorf("deleting somebody who plays: %q", no.Error)
	}
}

func TestOwnersAreInvitedByEmail(t *testing.T) {
	t.Parallel()
	a, post := withMail(t, often)
	admin := login(t, a, "boss@fans.in", adminPassword).Token
	hired := roll(t, a, 201, "POST", "/admin/teams/kav/owners", admin, fields{"email": "olga@fans.in", "name": "Olga"})
	if !hired.Emailed || hired.Password == "" {
		t.Errorf("hired: %+v", hired)
	}
	waitFor(t, "the invitation", func() bool { return post.count() == 1 })
	post.mu.Lock()
	msg := post.sent[0]
	post.mu.Unlock()
	link := fmt.Sprintf("https://%s/#forgot", a.Addr)
	if msg.Get("to") != "olga@fans.in" || msg.Get("subject") != "You look after Kaveri Cranes now" || !strings.Contains(msg.Get("text"), link) || !strings.Contains(msg.Get("html"), `href="`+link+`"`) || strings.Contains(msg.Encode(), hired.Password) {
		t.Errorf("the invitation: %v", msg)
	}
	// They choose a password of their own with a code, and find their team.
	time.Sleep(2 * often)
	if r := call(t, a, "POST", "/api/auth/forgot", "", fields{"email": "olga@fans.in"}); r.Status != 202 {
		t.Fatalf("forgot: %d %s", r.Status, r.Raw)
	}
	_, code := post.code(t, 2)
	in := call(t, a, "POST", "/api/auth/reset", "", fields{"email": "olga@fans.in", "code": code, "password": "my own one"})
	if in.Status != 200 || in.User.Role != store.RoleOwner || !in.User.Confirmed {
		t.Fatalf("reset: %d %s", in.Status, in.Raw)
	}
	roll(t, a, 200, "PATCH", "/admin/teams/kav", in.Token, fields{"name": "Kaveri Cranes", "short": "KAV"})

	// Somebody who has not shown that the email is theirs gets nothing.
	signUp(t, a, "stranger@fans.in")
	if no := roll(t, a, 409, "POST", "/admin/teams/kav/owners", admin, fields{"email": "stranger@fans.in"}); !strings.Contains(no.Error, "has not confirmed") {
		t.Errorf("a stranger: %q", no.Error)
	}
}
