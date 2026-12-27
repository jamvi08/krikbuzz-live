package api

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/mail"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// The owner of a team looks after its page, its players, and who of them plays. The admin says
// who that is. The database is asked every time, so taking a team away works at once.

// ownTeam stops everybody but the admin from touching a team that is not theirs.
func (a *API) ownTeam(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if a.owns(w, r, chi.URLParam(r, "team")) {
			next.ServeHTTP(w, r)
		}
	})
}

const notTheirs = "That is not one of your teams. The admin can give it to you."

// owns answers the request itself if the team is somebody else's.
func (a *API) owns(w http.ResponseWriter, r *http.Request, team string) bool {
	user := currentUser(r)
	if user.Role == store.RoleAdmin {
		return true
	}
	own, err := a.Store.TeamsOf(r.Context(), user.ID)
	if err != nil {
		broken(w, r, err)
		return false
	}
	if !slices.Contains(own, team) {
		fail(w, http.StatusForbidden, notTheirs)
		return false
	}
	return true
}

func (a *API) ownPlayer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if user := currentUser(r); user.Role != store.RoleAdmin {
			own, err := a.Store.OwnsPlayer(r.Context(), user.ID, chi.URLParam(r, "player"))
			if err != nil {
				broken(w, r, err)
				return
			}
			if !own {
				fail(w, http.StatusForbidden, "That player is not in one of your teams.")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// setLineup has the eleven of a team play in a match that has not started.
func (a *API) setLineup(w http.ResponseWriter, r *http.Request) {
	var body struct{ Match string }
	if !read(w, r, &body) {
		return
	}
	team := chi.URLParam(r, "team")
	if err := a.Store.SetLineup(r.Context(), team, body.Match); err != nil {
		refuse(w, r, err)
		return
	}
	a.changed(r.Context(), body.Match)
	a.showTeam(w, r, http.StatusOK, team, nil)
}

func (a *API) owners(w http.ResponseWriter, r *http.Request) {
	a.showOwners(w, r, http.StatusOK, nil)
}

func (a *API) showOwners(w http.ResponseWriter, r *http.Request, status int, more map[string]any) {
	list, err := a.Store.Owners(r.Context(), chi.URLParam(r, "team"))
	if err != nil {
		broken(w, r, err)
		return
	}
	answer := map[string]any{"owners": list}
	for name, value := range more {
		answer[name] = value
	}
	reply(w, status, answer)
}

func (a *API) addOwner(w http.ResponseWriter, r *http.Request) {
	var body struct{ Email, Name string }
	if !read(w, r, &body) {
		return
	}
	page, err := a.Store.TeamPage(r.Context(), chi.URLParam(r, "team"))
	if err != nil {
		refuse(w, r, err)
		return
	}
	user, password, ok := a.helper(w, r, body.Email, body.Name, store.RoleOwner)
	if !ok {
		return
	}
	err = a.Store.AddOwner(r.Context(), page.Team.ID, user.ID)
	if errors.Is(err, store.ErrNoUser) {
		fail(w, http.StatusConflict, justChanged)
		return
	}
	if err != nil {
		refuse(w, r, err)
		return
	}
	more := map[string]any{"emailed": a.invite(r, user, page.Team.Name, password != "")}
	if password != "" {
		more["password"] = password
	}
	a.showOwners(w, r, http.StatusCreated, more)
}

func (a *API) removeOwner(w http.ResponseWriter, r *http.Request) {
	err := a.Store.RemoveOwner(r.Context(), chi.URLParam(r, "team"), chi.URLParam(r, "user"))
	if errors.Is(err, store.ErrNoUser) {
		fail(w, http.StatusNotFound, "That person does not look after this team.")
		return
	}
	if err != nil {
		refuse(w, r, err)
		return
	}
	a.showOwners(w, r, http.StatusOK, nil)
}

const justChanged = "That account has just changed. Try again."

// helper finds the account of somebody who is to get a role, or creates one that has it. A new
// one gets a password that is shown once, to the admin. If ok is false, the request is answered.
func (a *API) helper(w http.ResponseWriter, r *http.Request, email, name, role string) (user store.User, password string, ok bool) {
	email, name = CleanEmail(email), strings.TrimSpace(name)
	if email == "" {
		fail(w, http.StatusBadRequest, "Enter a valid email address.")
		return user, "", false
	}
	user, _, err := a.Store.UserByEmail(r.Context(), email)
	switch {
	case errors.Is(err, store.ErrNoUser):
		if name == "" || strings.ContainsFunc(name, unicode.IsControl) || utf8.RuneCountInString(name) > maxName {
			reply(w, http.StatusBadRequest, map[string]any{
				"error": "Nobody has an account with that email. Enter a name of up to 40 characters to create one.", "newAccount": true,
			})
			return user, "", false
		}
		password = strings.ToLower(rand.Text()[:12])
		user, err = a.Auth.Hire(r.Context(), email, name, password, role)
	case err != nil:
	case user.Role == store.RoleAdmin:
		fail(w, http.StatusConflict, user.Name+" is the admin, and can do everything already.")
		return user, "", false
	case a.Post != nil && !user.Confirmed && user.Role == store.RoleFan:
		// Anybody can sign up with anybody's email. Do not hand anything to a stranger.
		fail(w, http.StatusConflict, user.Name+" has not confirmed that this email is theirs. They can do that on their account page.")
		return user, "", false
	}
	if errors.Is(err, store.ErrEmailTaken) {
		fail(w, http.StatusConflict, justChanged)
		return user, "", false
	}
	if err != nil {
		broken(w, r, err)
		return user, "", false
	}
	return user, password, true
}

// invite tells somebody by email that they look after a team now, and says whether that went
// out. The password is not in there: they choose one of their own.
func (a *API) invite(r *http.Request, user store.User, team string, fresh bool) bool {
	if a.Post == nil || !mail.Reachable(user.Email) {
		return false
	}
	if wait, err := a.Post.take(r.Context(), user.Email, a.client(r)); wait > 0 || err != nil {
		return false
	}
	site := "https://" + r.Host
	if from, err := url.Parse(r.Header.Get("Origin")); err == nil && from.Host != "" && (from.Scheme == "https" || from.Scheme == "http") {
		site = from.Scheme + "://" + from.Host // the page the admin is on
	}
	invitation := mail.Invitation{
		Title: "You look after " + team + " now", What: "The admin of Krikbuzz Live has made you the owner of this team. You can change its page, its players, and who of them plays.",
		How: "Sign in with this email address. Your team is on your account page.", Link: site + "/#account", Button: "Open your team",
	}
	if fresh {
		invitation.How = "We have created an account for you. Enter this email address, and we send you a code to choose a password with. Then your team is on your account page."
		invitation.Link, invitation.Button = site+"/#forgot", "Choose a password"
	}
	msg, err := mail.Invite(user.Email, invitation)
	if err != nil {
		return false
	}
	a.later("invitation", func(ctx context.Context) error {
		if wait, err := a.Post.All.Take(ctx, "mail:all"); err != nil || wait > 0 {
			return errors.Join(err, errors.New("no email is left for today"))
		}
		err := a.Post.Mailgun.Send(ctx, msg)
		a.Post.refused.Store(err != nil)
		return err
	})
	return !a.Post.refused.Load()
}
