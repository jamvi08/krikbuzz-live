package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/jamvi08/krikbuzz-live/backend/internal/auth"
	"github.com/jamvi08/krikbuzz-live/backend/internal/limit"
	"github.com/jamvi08/krikbuzz-live/backend/internal/mail"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// Post emails the codes, and keeps anyone from using us to flood a mailbox.
type Post struct {
	Mailgun *mail.Mailgun
	Limits  []Limit
	// All counts every email together, because the plan has a limit too.
	All *limit.Rate

	sending sync.WaitGroup
	// refused: the last email did not get out. We go on trying, but promise nothing.
	refused atomic.Bool
}

// Limit is one of the limits on asking for emails.
type Limit struct {
	*limit.Rate
	// By is "address" or "client": what is counted.
	By string
}

const (
	noMail    = "This server does not send emails."
	notNow    = "We cannot send emails right now. Try again in a few minutes."
	wrongCode = "That code is wrong or too old. Check it, or ask for a new one."
	sendTime  = 15 * time.Second
)

// Wait lets the emails that are on their way go out.
func (p *Post) Wait() { p.sending.Wait() }

// allowed counts a wish for an email, whether or not we know the address, so that the answer
// says nothing about who has an account. It answers the request itself if it is one too many.
func (a *API) allowed(w http.ResponseWriter, r *http.Request, email string) bool {
	wait, err := a.Post.take(r.Context(), email, a.client(r))
	if err != nil { // Redis is down: without counting we send nothing
		slog.Warn("emails cannot be counted, so none goes out", "err", err)
		fail(w, http.StatusServiceUnavailable, notNow)
		return false
	}
	if wait > 0 {
		seconds := int(math.Ceil(wait.Seconds()))
		w.Header().Set("Retry-After", fmt.Sprint(seconds))
		again := fmt.Sprintf("in %d seconds", seconds)
		if seconds > 90 {
			again = fmt.Sprintf("in %d minutes", (seconds+59)/60)
		}
		fail(w, http.StatusTooManyRequests, "That is too soon for another email. Try again "+again+".")
		return false
	}
	return true
}

func (p *Post) take(ctx context.Context, email, client string) (time.Duration, error) {
	sum := sha256.Sum256([]byte(email)) // no addresses in Redis
	keys := map[string]string{"address": hex.EncodeToString(sum[:]), "client": client}
	for _, l := range p.Limits {
		if wait, err := l.Take(ctx, fmt.Sprintf("mail:%s:%s:%s", l.By, l.Window, keys[l.By])); wait > 0 || err != nil {
			return wait, err
		}
	}
	return 0, nil
}

// send makes a new code and emails it.
func (a *API) send(ctx context.Context, user store.User, purpose string) error {
	if wait, err := a.Post.All.Take(ctx, "mail:all"); err != nil {
		return err
	} else if wait > 0 {
		return errors.New("that was the last email for today")
	}
	code, err := a.Auth.NewCode(ctx, user.ID, purpose)
	if err != nil {
		return err
	}
	title, why := "Confirm your email", "Type this code in the app to confirm your email address."
	if purpose == store.ToReset {
		title, why = "Choose a new password", "Somebody, hopefully you, forgot the password of this account. Type this code in the app to choose a new one."
	}
	msg, err := mail.Code(user.Email, code, title, why, auth.CodeLife)
	if err != nil {
		return err
	}
	err = a.Post.Mailgun.Send(ctx, msg)
	a.Post.refused.Store(err != nil)
	return err
}

// later sends without letting anyone wait for it.
func (a *API) later(what string, do func(ctx context.Context) error) {
	a.Post.sending.Go(func() {
		ctx, cancel := context.WithTimeout(context.Background(), sendTime)
		defer cancel()
		if err := do(ctx); err != nil {
			slog.Warn("email not sent", "what", what, "err", err)
		}
	})
}

// welcome emails a new fan their first code. It never gets in the way of signing up.
func (a *API) welcome(r *http.Request, user store.User) (sent bool) {
	if a.Post == nil || !mail.Reachable(user.Email) {
		return false
	}
	if wait, err := a.Post.take(r.Context(), user.Email, a.client(r)); wait > 0 || err != nil {
		return false
	}
	a.later("sign-up", func(ctx context.Context) error { return a.send(ctx, user, store.ToConfirm) })
	return !a.Post.refused.Load()
}

func (a *API) sendConfirm(w http.ResponseWriter, r *http.Request) {
	user := currentUser(r)
	switch {
	case user.Confirmed:
		reply(w, http.StatusOK, map[string]bool{"sent": false})
		return
	case a.Post == nil:
		fail(w, http.StatusServiceUnavailable, noMail)
		return
	case !mail.Reachable(user.Email):
		fail(w, http.StatusBadRequest, "No email can reach that address.")
		return
	case !a.allowed(w, r, user.Email):
		return
	}
	if err := a.send(r.Context(), user, store.ToConfirm); err != nil {
		slog.Warn("email not sent", "what", "confirm", "err", err)
		fail(w, http.StatusServiceUnavailable, notNow)
		return
	}
	reply(w, http.StatusAccepted, map[string]bool{"sent": true})
}

func (a *API) confirm(w http.ResponseWriter, r *http.Request) {
	var body struct{ Code string }
	if !read(w, r, &body) {
		return
	}
	user := currentUser(r)
	err := a.Auth.ConfirmEmail(r.Context(), user, digits(body.Code))
	switch {
	case user.Confirmed, err == nil:
		user.Confirmed = true
		reply(w, http.StatusOK, map[string]store.User{"user": user})
	case errors.Is(err, store.ErrWrongCode):
		fail(w, http.StatusBadRequest, wrongCode)
	default:
		broken(w, r, err)
	}
}

// forgot gives the same answer, just as quickly, whether or not there is such an account.
func (a *API) forgot(w http.ResponseWriter, r *http.Request) {
	var body struct{ Email string }
	if !read(w, r, &body) {
		return
	}
	email := CleanEmail(body.Email)
	switch {
	case email == "":
		fail(w, http.StatusBadRequest, "Enter a valid email address.")
		return
	case a.Post == nil:
		fail(w, http.StatusServiceUnavailable, noMail)
		return
	case !a.allowed(w, r, email):
		return
	}
	a.later("forgotten password", func(ctx context.Context) error {
		user, _, err := a.Store.UserByEmail(ctx, email)
		// The admin's password is in the settings of the server, and only there.
		if errors.Is(err, store.ErrNoUser) || user.Role == store.RoleAdmin || !mail.Reachable(email) {
			return nil
		}
		if err != nil {
			return err
		}
		return a.send(ctx, user, store.ToReset)
	})
	if a.Post.refused.Load() {
		fail(w, http.StatusServiceUnavailable, notNow)
		return
	}
	reply(w, http.StatusAccepted, map[string]bool{"sent": true})
}

func (a *API) reset(w http.ResponseWriter, r *http.Request) {
	var body struct{ Email, Code, Password string }
	if !read(w, r, &body) {
		return
	}
	if problem := passwordProblem(body.Password); problem != "" {
		fail(w, http.StatusBadRequest, problem)
		return
	}
	user, token, err := a.Auth.ResetPassword(r.Context(), CleanEmail(body.Email), digits(body.Code), body.Password)
	switch {
	case errors.Is(err, store.ErrWrongCode):
		fail(w, http.StatusBadRequest, wrongCode)
	case err != nil:
		broken(w, r, err)
	default:
		reply(w, http.StatusOK, session{Token: token, User: user})
	}
}

// digits forgives spaces, as in "482 913".
func digits(code string) string { return strings.Join(strings.Fields(code), "") }

func passwordProblem(password string) string {
	switch {
	case utf8.RuneCountInString(password) < minPassword:
		return "Use at least 6 characters for the password."
	case len(password) > auth.MaxPassword:
		return "That password is too long. Use at most 72 characters."
	}
	return ""
}
