package api

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/rooms"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// This is the admin portal. The admin may do everything here. A moderator may set up, run and
// score the matches the admin gave them, and does not even learn that there are others. What
// there is about teams and players is in roster.go.

const (
	maxMatches = 30 // each one costs every server a little work, even when nobody watches it
	maxNote    = 140
	// The demo has to have a ball every 3 seconds, and saving one takes a moment.
	slowestDemo = 2800 * time.Millisecond
)

func (a *API) staff(r chi.Router) {
	r.Use(staffOnly)
	r.Get("/matches", a.managed)
	r.With(adminOnly).Post("/matches", a.addMatch)
	r.Get("/teams", a.allTeams) // to set up a match with
	r.Route("/matches/{id}", func(r chi.Router) {
		r.Use(a.ownMatch)
		r.Get("/", a.manage)
		r.Patch("/", a.editMatch)
		r.Post("/phase", a.setPhase)
		r.Post("/ball", a.scoreBall)
		r.Post("/undo", a.undoBall)
		r.With(adminOnly).Delete("/", a.deleteMatch)
	})
	r.Group(func(r chi.Router) {
		r.Use(adminOnly)
		r.Get("/moderators", a.moderators)
		r.Post("/moderators", a.addModerator)
		r.Put("/moderators/{user}", a.giveMatches)
		r.Delete("/moderators/{user}", a.removeModerator)
		a.roster(r)
	})
}

func staffOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if role := currentUser(r).Role; role != store.RoleAdmin && role != store.RoleModerator {
			fail(w, http.StatusForbidden, "Only the admin and moderators can do that.")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ownMatch stops moderators from touching a match that was not given to them. The database is
// asked every time, so taking a match away works at once.
func (a *API) ownMatch(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := chi.URLParam(r, "id")
		if user := currentUser(r); user.Role != store.RoleAdmin {
			own, err := a.Store.MatchesOf(r.Context(), user.ID)
			if err != nil {
				broken(w, r, err)
				return
			}
			if !slices.Contains(own, id) {
				fail(w, http.StatusForbidden, "That match is not one of yours. The admin can give it to you.")
				return
			}
		}
		if a.Rooms.Room(id) == nil {
			fail(w, http.StatusNotFound, "No match with that id.")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// managedMatch is all that staff can see and set about a match.
type managedMatch struct {
	matchSummary
	Phase      string  `json:"phase"` // the same as status, but also while the match is switched off
	Shown      bool    `json:"shown"`
	Demo       bool    `json:"demo"`
	Scoring    string  `json:"scoring"` // auto or manual
	Repeats    bool    `json:"repeats"`
	IntervalMS int64   `json:"intervalMs"` // 0 is the usual speed
	Pitch      string  `json:"pitch"`
	Favourite  string  `json:"favourite"`
	StartsAt   *string `json:"startsAt"`
	Note       string  `json:"note"`
	Version    int     `json:"version"`
	Fans       int     `json:"fans"` // on this server
}

func managed(room *rooms.Room) managedMatch {
	f := room.Feed.Fixture()
	m := managedMatch{
		matchSummary: summarize(room.Feed), Phase: f.Phase, Shown: f.Shown, Demo: f.ID == cricket.DemoID,
		Scoring: f.Scoring, Repeats: f.Repeats, IntervalMS: f.Interval.Milliseconds(),
		Pitch: f.Conditions.Pitch, Favourite: f.Conditions.Favourite, Note: f.Note, Version: f.Version, Fans: room.Feed.Fans(),
	}
	if f.StartsAt != nil {
		at := cricket.Timestamp(*f.StartsAt)
		m.StartsAt = &at
	}
	return m
}

func (a *API) managed(w http.ResponseWriter, r *http.Request) {
	user := currentUser(r)
	var own []string
	if user.Role != store.RoleAdmin {
		var err error
		if own, err = a.Store.MatchesOf(r.Context(), user.ID); err != nil {
			broken(w, r, err)
			return
		}
	}
	list := []managedMatch{}
	for _, room := range a.Rooms.All() {
		if user.Role == store.RoleAdmin || slices.Contains(own, room.Feed.ID) {
			list = append(list, managed(room))
		}
	}
	reply(w, http.StatusOK, map[string]any{"matches": list})
}

// manage answers with one match, its players and its scoreboard.
func (a *API) manage(w http.ResponseWriter, r *http.Request) {
	a.showManaged(w, http.StatusOK, chi.URLParam(r, "id"), nil)
}

func (a *API) showManaged(w http.ResponseWriter, status int, id string, ball *cricket.Ball) {
	room := a.Rooms.Room(id)
	if room == nil {
		fail(w, http.StatusNotFound, "No match with that id.")
		return
	}
	now := room.Feed.Snapshot(12)
	reply(w, status, map[string]any{
		"settings": managed(room), "match": now.Match, "state": now.State, "recent": now.Recent, "ball": ball,
	})
}

// settings are what staff can change about a match. What is left out stays as it is.
type settings struct {
	Title      *string          `json:"title"`
	Venue      *string          `json:"venue"`
	Overs      *int             `json:"overs"`
	Teams      *[2]cricket.Team `json:"teams"` // the first one bats first
	Scoring    *string          `json:"scoring"`
	Repeats    *bool            `json:"repeats"`
	IntervalMS *int64           `json:"intervalMs"`
	Pitch      *string          `json:"pitch"`
	Favourite  *string          `json:"favourite"`
	StartsAt   *string          `json:"startsAt"` // "" for no time
	Note       *string          `json:"note"`
	Shown      *bool            `json:"shown"`
	// Version is the one that was changed. If there is a newer one, nothing happens.
	Version *int `json:"version"`
}

func set[T any](into *T, from *T) {
	if from != nil {
		*into = *from
	}
}

func setText(into *string, from *string) {
	if from != nil {
		*into = cleanMessage(*from)
	}
}

// apply changes a match and says what is wrong with the result, if anything.
func (s *settings) apply(f *store.Fixture) error {
	setText(&f.Title, s.Title)
	setText(&f.Venue, s.Venue)
	setText(&f.Note, s.Note)
	set(&f.Overs, s.Overs)
	set(&f.Scoring, s.Scoring)
	set(&f.Repeats, s.Repeats)
	set(&f.Conditions.Pitch, s.Pitch)
	set(&f.Conditions.Favourite, s.Favourite)
	set(&f.Shown, s.Shown)
	if s.IntervalMS != nil {
		f.Interval = time.Duration(*s.IntervalMS) * time.Millisecond
	}
	if s.Teams != nil {
		f.Teams = *s.Teams
		for i := range f.Teams {
			t := &f.Teams[i]
			t.Name, t.Short = cleanMessage(t.Name), strings.ToUpper(cleanMessage(t.Short))
			t.ID = cmp.Or(t.ID, strings.ToLower(t.Short))
			for j := range t.Players {
				t.Players[j].Name = cleanMessage(t.Players[j].Name)
			}
		}
	}
	if s.StartsAt != nil {
		f.StartsAt = nil
		if *s.StartsAt != "" {
			at, err := time.Parse(time.RFC3339, *s.StartsAt)
			if err != nil {
				return cricket.Refused("That start time is not valid.")
			}
			f.StartsAt = &at
		}
	}
	switch {
	case f.Scoring != store.Auto && f.Scoring != store.Manual:
		return cricket.Refused("scoring must be auto or manual.")
	case f.Interval != 0 && (f.Interval < time.Second || f.Interval > time.Minute):
		return cricket.Refused("There can be 1 to 60 seconds between two balls.")
	case !slices.Contains([]string{"", "batting", "bowling"}, f.Conditions.Pitch):
		return cricket.Refused("pitch must be batting, bowling or empty.")
	case !slices.Contains([]string{"", f.Teams[0].ID, f.Teams[1].ID}, f.Conditions.Favourite):
		return cricket.Refused("The stronger team has to be one of the two.")
	case utf8.RuneCountInString(f.Note) > maxNote:
		return cricket.Refused(fmt.Sprintf("Keep the message to fans under %d characters.", maxNote))
	}
	if f.ID == cricket.DemoID && (f.Scoring != store.Auto || !f.Repeats || f.Phase != store.Live || f.Interval > slowestDemo) {
		return cricket.Refused("The demo match always bowls by itself, at least every 2.8 seconds, and starts again when it ends. You can switch it off instead.")
	}
	return f.Check()
}

func (a *API) addMatch(w http.ResponseWriter, r *http.Request) {
	var body settings
	if !read(w, r, &body) {
		return
	}
	if len(a.Rooms.All()) >= maxMatches {
		fail(w, http.StatusConflict, fmt.Sprintf("There can be %d matches. Delete one you no longer need.", maxMatches))
		return
	}
	f := &store.Fixture{Phase: store.Upcoming, Shown: true, Scoring: store.Auto}
	if err := body.apply(f); err != nil {
		refuse(w, r, err)
		return
	}
	for {
		name := strings.ToLower(f.Teams[0].Short + "-" + f.Teams[1].Short)
		f.ID = name + "-" + strings.ToLower(rand.Text()[:4]) // so that an address never comes to mean another match
		err := a.Store.AddMatch(r.Context(), f)
		if errors.Is(err, store.ErrTaken) {
			continue
		}
		if err != nil {
			broken(w, r, err)
			return
		}
		break
	}
	a.changed(r.Context(), f.ID)
	a.showManaged(w, http.StatusCreated, f.ID, nil)
}

// changed has this server and all others look at a match again.
func (a *API) changed(ctx context.Context, id string) {
	if err := a.Rooms.Follow(ctx); err != nil {
		slog.Error("a change to a match is not shown yet, trying again", "match", id, "err", err)
	}
	if err := a.Messenger.MatchChanged(ctx, id); err != nil {
		slog.Warn("other servers will find this change by themselves", "match", id, "err", err)
	}
}

// change edits the match in the address, and answers with how it is then.
func (a *API) change(w http.ResponseWriter, r *http.Request, do func(f *store.Fixture, balls []cricket.Ball) error) {
	id := chi.URLParam(r, "id")
	if err := a.Store.EditMatch(r.Context(), id, do); err != nil {
		refuse(w, r, err)
		return
	}
	a.changed(r.Context(), id)
	a.showManaged(w, http.StatusOK, id, nil)
}

func (a *API) editMatch(w http.ResponseWriter, r *http.Request) {
	var body settings
	if !read(w, r, &body) {
		return
	}
	if body.Shown != nil && currentUser(r).Role != store.RoleAdmin {
		fail(w, http.StatusForbidden, "Only an admin can switch a match on or off.")
		return
	}
	a.change(w, r, func(f *store.Fixture, balls []cricket.Ball) error {
		if body.Version != nil && *body.Version != f.Version {
			return store.ErrNoVersion
		}
		was := f.Match
		if err := body.apply(f); err != nil {
			return err
		}
		return f.Allows(&was, balls)
	})
}

// setPhase starts, pauses and ends a match.
func (a *API) setPhase(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Phase string
		Note  *string
	}
	if !read(w, r, &body) {
		return
	}
	a.change(w, r, func(f *store.Fixture, balls []cricket.Ball) error {
		now, err := cricket.Replay(&f.Match, balls)
		if err != nil {
			return err
		}
		switch {
		case !slices.Contains([]string{store.Upcoming, store.Live, store.Paused, store.Finished}, body.Phase):
			return cricket.Refused("phase must be upcoming, live, paused or finished.")
		case body.Phase == store.Live && !f.Shown:
			return cricket.Refused("Fans cannot see this match yet. The admin has to switch it on first.")
		case body.Phase == store.Live && f.Over(now):
			return cricket.Refused("This match is over. Make a copy to play it again.")
		case body.Phase == store.Paused && f.Phase != store.Live && f.Phase != store.Paused:
			return cricket.Refused("Only a match that is being played can be paused.")
		case body.Phase == store.Upcoming && len(balls) > 0:
			return cricket.Refused("This match has started already.")
		}
		if body.Phase == store.Upcoming && f.StartsAt != nil && f.StartsAt.Before(time.Now()) {
			f.StartsAt = nil // or it would start again at once
		}
		f.Phase, f.Note = body.Phase, "" // what was said about a pause is not true any more
		return (&settings{Note: body.Note}).apply(f)
	})
}

// scoreBall adds the next ball: the one the scorer describes or, in a match that the computer
// bowls, the next one at once.
func (a *API) scoreBall(w http.ResponseWriter, r *http.Request) {
	var body struct {
		// Seq is the last ball the scorer had seen, so that a second tap does not count twice.
		Seq  *int
		Play *cricket.Play
	}
	if !read(w, r, &body) {
		return
	}
	id := chi.URLParam(r, "id")
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	runner := a.Rooms.Room(id).Runner
	var ball cricket.Ball
	var err error
	switch {
	case body.Play == nil:
		ball, err = runner.BowlNow(ctx)
	case body.Seq == nil:
		err = cricket.Refused("seq is missing: the last ball you have seen.")
	default:
		ball, err = runner.Score(ctx, *body.Play, *body.Seq)
	}
	if err != nil {
		refuse(w, r, err)
		return
	}
	if a.Rooms.Room(id).Feed.Fixture().Over(a.Rooms.Room(id).Feed.State()) {
		a.changed(r.Context(), id) // that ball decided the match
	}
	a.showManaged(w, http.StatusCreated, id, &ball)
}

func (a *API) undoBall(w http.ResponseWriter, r *http.Request) {
	var body struct{ Seq int }
	if !read(w, r, &body) {
		return
	}
	id := chi.URLParam(r, "id")
	if a.Rooms.Room(id).Feed.Fixture().Scoring != store.Manual {
		refuse(w, r, cricket.Refused("Only balls that were scored by hand can be taken back."))
		return
	}
	if err := a.Store.UndoBall(r.Context(), id, body.Seq); err != nil {
		refuse(w, r, err)
		return
	}
	a.changed(r.Context(), id)
	a.showManaged(w, http.StatusOK, id, nil)
}

func (a *API) deleteMatch(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if id == cricket.DemoID {
		refuse(w, r, cricket.Refused("The demo match cannot be deleted. You can switch it off."))
		return
	}
	if err := a.Store.DeleteMatch(r.Context(), id); err != nil {
		refuse(w, r, err)
		return
	}
	a.changed(r.Context(), id)
	reply(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (a *API) moderators(w http.ResponseWriter, r *http.Request) {
	a.showModerators(w, r, http.StatusOK, "")
}

// addModerator makes a fan into a moderator, or creates an account for somebody new. That one
// gets a password that is shown once, to the admin.
func (a *API) addModerator(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email, Name string
		Matches     []string
	}
	if !read(w, r, &body) {
		return
	}
	email, name := CleanEmail(body.Email), strings.TrimSpace(body.Name)
	if email == "" {
		fail(w, http.StatusBadRequest, "Enter a valid email address.")
		return
	}
	user, _, err := a.Store.UserByEmail(r.Context(), email)
	password := ""
	switch {
	case errors.Is(err, store.ErrNoUser):
		if name == "" || strings.ContainsFunc(name, unicode.IsControl) || utf8.RuneCountInString(name) > maxName {
			reply(w, http.StatusBadRequest, map[string]any{
				"error": "Nobody has an account with that email. Enter a name of up to 40 characters to create one.", "newAccount": true,
			})
			return
		}
		password = strings.ToLower(rand.Text()[:12])
		user, err = a.Auth.HireModerator(r.Context(), email, name, password)
	case err != nil:
	case user.Role != store.RoleFan:
		fail(w, http.StatusConflict, user.Name+" is on the team already.")
		return
	case a.Post != nil && !user.Confirmed:
		// Anybody can sign up with anybody's email. Do not hand a match to a stranger.
		fail(w, http.StatusConflict, user.Name+" has not confirmed that this email is theirs. They can do that on their account page.")
		return
	default:
		err = a.Store.AddModerator(r.Context(), user.ID)
	}
	if err == nil {
		err = a.Store.GiveMatches(r.Context(), user.ID, body.Matches)
	}
	if errors.Is(err, store.ErrEmailTaken) || errors.Is(err, store.ErrNoUser) {
		fail(w, http.StatusConflict, "That account has just changed. Try again.")
		return
	}
	if err != nil {
		broken(w, r, err)
		return
	}
	a.showModerators(w, r, http.StatusCreated, password)
}

func (a *API) showModerators(w http.ResponseWriter, r *http.Request, status int, password string) {
	list, err := a.Store.Moderators(r.Context())
	if err != nil {
		broken(w, r, err)
		return
	}
	answer := map[string]any{"moderators": list}
	if password != "" {
		answer["password"] = password
	}
	reply(w, status, answer)
}

func (a *API) giveMatches(w http.ResponseWriter, r *http.Request) {
	var body struct{ Matches []string }
	if !read(w, r, &body) {
		return
	}
	if err := a.Store.GiveMatches(r.Context(), chi.URLParam(r, "user"), body.Matches); err != nil {
		refuse(w, r, err)
		return
	}
	a.showModerators(w, r, http.StatusOK, "")
}

func (a *API) removeModerator(w http.ResponseWriter, r *http.Request) {
	if err := a.Store.RemoveModerator(r.Context(), chi.URLParam(r, "user")); err != nil {
		refuse(w, r, err)
		return
	}
	a.showModerators(w, r, http.StatusOK, "")
}

// refuse answers with what is wrong, if that is something the caller can do something about.
func refuse(w http.ResponseWriter, r *http.Request, err error) {
	why, refused := errors.AsType[cricket.Refused](err)
	switch {
	case refused:
		fail(w, http.StatusUnprocessableEntity, string(why))
	case errors.Is(err, store.ErrMovedOn) || errors.Is(err, store.ErrLostMatch):
		fail(w, http.StatusConflict, "The score has just changed. Check it and try again.")
	case errors.Is(err, store.ErrNoVersion):
		fail(w, http.StatusConflict, "This match has changed since you opened it. Load it again, then make your change.")
	case errors.Is(err, store.ErrNothing):
		fail(w, http.StatusConflict, "There is no ball to take back.")
	case errors.Is(err, store.ErrNoMatch):
		fail(w, http.StatusNotFound, "No match with that id.")
	case errors.Is(err, store.ErrNoUser):
		fail(w, http.StatusNotFound, "That person is not a moderator.")
	case errors.Is(err, store.ErrNoTeam):
		fail(w, http.StatusNotFound, "There is no such team.")
	case errors.Is(err, store.ErrNoPlayer):
		fail(w, http.StatusNotFound, "There is no such player.")
	case errors.Is(err, store.ErrNameTaken):
		fail(w, http.StatusConflict, "That name is taken already.")
	default:
		broken(w, r, err)
	}
}
