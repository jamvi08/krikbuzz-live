package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/mail"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jamvi08/krikbuzz-live/backend/internal/auth"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const (
	minPassword = 6
	maxName     = 40
	maxEmail    = 254
	maxBody     = 16 << 10
)

// CleanEmail returns the email the way we store it, or "" if it is not one.
func CleanEmail(raw string) string {
	email := strings.ToLower(strings.TrimSpace(raw))
	address, err := mail.ParseAddress(email)
	if err != nil || address.Address != email || len(email) > maxEmail {
		return ""
	}
	return email
}

type session struct {
	Token string     `json:"token"`
	User  store.User `json:"user"`
}

func (a *API) signUp(w http.ResponseWriter, r *http.Request) {
	// Anything else that is sent, such as a role, is not even read.
	var body struct{ Email, Password, Name string }
	if !read(w, r, &body) {
		return
	}
	email, name := CleanEmail(body.Email), strings.TrimSpace(body.Name)
	switch {
	case email == "":
		fail(w, http.StatusBadRequest, "Enter a valid email address.")
		return
	case utf8.RuneCountInString(body.Password) < minPassword:
		fail(w, http.StatusBadRequest, "Use at least 6 characters for the password.")
		return
	case len(body.Password) > auth.MaxPassword:
		fail(w, http.StatusBadRequest, "That password is too long. Use at most 72 characters.")
		return
	case name == "" || strings.ContainsFunc(name, unicode.IsControl):
		fail(w, http.StatusBadRequest, "Enter your name.")
		return
	case utf8.RuneCountInString(name) > maxName:
		fail(w, http.StatusBadRequest, "That name is too long. Use at most 40 characters.")
		return
	}
	user, token, err := a.Auth.SignUp(r.Context(), email, name, body.Password)
	switch {
	case errors.Is(err, store.ErrEmailTaken):
		fail(w, http.StatusConflict, "That email already has an account. Sign in instead.")
	case err != nil:
		broken(w, r, err)
	default:
		reply(w, http.StatusCreated, session{token, user})
	}
}

func (a *API) login(w http.ResponseWriter, r *http.Request) {
	var body struct{ Email, Password string }
	if !read(w, r, &body) {
		return
	}
	if body.Email == "" || body.Password == "" {
		fail(w, http.StatusBadRequest, "Enter your email and password.")
		return
	}
	from, _, _ := net.SplitHostPort(r.RemoteAddr)
	user, token, err := a.Auth.Login(r.Context(), strings.ToLower(strings.TrimSpace(body.Email)), body.Password, from)
	switch {
	case errors.Is(err, auth.ErrWrongLogin):
		fail(w, http.StatusUnauthorized, "Wrong email or password.")
	case errors.Is(err, auth.ErrTooManyTries):
		w.Header().Set("Retry-After", "900")
		fail(w, http.StatusTooManyRequests, "Too many wrong passwords. Try again in 15 minutes.")
	case err != nil:
		broken(w, r, err)
	default:
		reply(w, http.StatusOK, session{token, user})
	}
}

func (a *API) me(w http.ResponseWriter, r *http.Request) {
	reply(w, http.StatusOK, map[string]store.User{"user": currentUser(r)})
}

type userKey struct{}

// currentUser is only for handlers behind signedIn.
func currentUser(r *http.Request) store.User { return r.Context().Value(userKey{}).(store.User) }

// signedIn stops anyone without a valid token (401) and tells the handler who it is.
func (a *API) signedIn(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		if !strings.EqualFold(scheme, "Bearer") {
			token = ""
		}
		user, err := a.Auth.User(r.Context(), strings.TrimSpace(token))
		switch {
		case errors.Is(err, auth.ErrBadToken):
			w.Header().Set("WWW-Authenticate", "Bearer")
			fail(w, http.StatusUnauthorized, "Sign in first.")
		case err != nil:
			broken(w, r, err)
		default:
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), userKey{}, user)))
		}
	})
}

// adminOnly goes after signedIn and stops everyone who is not an admin (403).
func adminOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if currentUser(r).Role != store.RoleAdmin {
			fail(w, http.StatusForbidden, "Only an admin can do that.")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// read decodes a JSON body, answering 400 itself if there is something wrong with it.
func read(w http.ResponseWriter, r *http.Request, into any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(into); err != nil {
		fail(w, http.StatusBadRequest, "The request is not valid JSON of the expected shape.")
		return false
	}
	return true
}

// broken is for our own faults: the details go to the log, never to the caller.
func broken(w http.ResponseWriter, r *http.Request, err error) {
	if r.Context().Err() != nil {
		return // the caller has gone
	}
	slog.Error("request failed", "method", r.Method, "path", r.URL.Path, "err", err)
	fail(w, http.StatusInternalServerError, "Something went wrong on our side.")
}
