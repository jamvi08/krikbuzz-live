// Package auth answers "who is this?": passwords, tokens and logins.
package auth

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"runtime"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"

	"github.com/jamvi08/krikbuzz-live/backend/internal/limit"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const (
	tokenLife = 7 * 24 * time.Hour
	issuer    = "krikbuzz"

	// MaxPassword is a limit of bcrypt, which looks at 72 bytes and no more.
	MaxPassword = 72
	minSecret   = 32
)

var (
	ErrWrongLogin   = errors.New("wrong email or password")
	ErrTooManyTries = errors.New("too many wrong passwords")
	ErrBadToken     = errors.New("missing, wrong or expired token")
)

type Auth struct {
	secret   []byte
	users    *store.Store
	failures *limit.Failures
	cost     int
	// slots limits how many passwords are worked on at once. bcrypt is slow on
	// purpose, and a rush of logins must not take the processor away from the match.
	slots chan struct{}
	// decoy is compared when the email is unknown, so that takes as long as a wrong
	// password does and does not reveal who has an account.
	decoy []byte
}

func New(secret string, users *store.Store, failures *limit.Failures, cost int) (*Auth, error) {
	if len(secret) < minSecret {
		return nil, fmt.Errorf("JWT_SECRET must be at least %d characters (npm run dev writes one to .env for you)", minSecret)
	}
	decoy, err := bcrypt.GenerateFromPassword([]byte("nobody has this password"), cost)
	if err != nil {
		return nil, err
	}
	slots := make(chan struct{}, max(1, runtime.NumCPU()-1))
	return &Auth{[]byte(secret), users, failures, cost, slots, decoy}, nil
}

// slot waits for a turn at the processor. Call the function it returns when done.
func (a *Auth) slot(ctx context.Context) (done func(), err error) {
	select {
	case a.slots <- struct{}{}:
		return func() { <-a.slots }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (a *Auth) hash(ctx context.Context, password string) (string, error) {
	done, err := a.slot(ctx)
	if err != nil {
		return "", err
	}
	defer done()
	hash, err := bcrypt.GenerateFromPassword([]byte(password), a.cost)
	return string(hash), err
}

// SignUp creates a fan and signs them in. It returns store.ErrEmailTaken if the
// email is in use.
func (a *Auth) SignUp(ctx context.Context, email, name, password string) (store.User, string, error) {
	hash, err := a.hash(ctx, password)
	if err != nil {
		return store.User{}, "", err
	}
	now := time.Now().Truncate(time.Second) // tokens count in whole seconds
	user, err := a.users.AddFan(ctx, email, name, hash, now)
	if err != nil {
		return store.User{}, "", err
	}
	token, err := a.issue(user.ID, now)
	return user, token, err
}

// Hire creates an account for somebody who helps to run things.
func (a *Auth) Hire(ctx context.Context, email, name, password, role string) (store.User, error) {
	hash, err := a.hash(ctx, password)
	if err != nil {
		return store.User{}, err
	}
	return a.users.Hire(ctx, email, name, hash, role, time.Now().Truncate(time.Second))
}

// Login checks a password. from is the caller's address: failures are counted for
// each account and address together, so nobody can lock another person out.
func (a *Auth) Login(ctx context.Context, email, password, from string) (store.User, string, error) {
	fail := func(err error) (store.User, string, error) { return store.User{}, "", err }
	user, credentials, err := a.users.UserByEmail(ctx, email)
	known := err == nil
	if !known && !errors.Is(err, store.ErrNoUser) {
		return fail(err)
	}

	done, err := a.slot(ctx)
	if err != nil {
		return fail(err)
	}
	defer done()

	// Checked while holding a slot, so a burst of guesses sent at once cannot slip
	// past the count. If Redis is down we let people in rather than lock everyone out.
	sum := sha256.Sum256([]byte(email + "\n" + from))
	key := "login:" + hex.EncodeToString(sum[:])
	blocked, err := a.failures.Blocked(ctx, key)
	if err != nil {
		slog.Warn("login failures cannot be counted", "err", err)
	}
	if blocked {
		return fail(ErrTooManyTries)
	}

	hash := a.decoy
	if known {
		hash = []byte(credentials.PasswordHash)
	}
	if bcrypt.CompareHashAndPassword(hash, []byte(password)) != nil || !known {
		if err := a.failures.Add(ctx, key); err != nil {
			slog.Warn("login failure not counted", "err", err)
		}
		return fail(ErrWrongLogin)
	}
	if err := a.failures.Clear(ctx, key); err != nil {
		slog.Warn("login failures not cleared", "err", err)
	}
	now := time.Now()
	if now.Before(credentials.PasswordChangedAt) {
		now = credentials.PasswordChangedAt // changed this very second: see ResetPassword
	}
	token, err := a.issue(user.ID, now)
	return user, token, err
}

func (a *Auth) issue(userID string, now time.Time) (string, error) {
	return jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		Issuer: issuer, Subject: userID,
		IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(tokenLife)),
	}).SignedString(a.secret)
}

// User returns who a token belongs to. The token only says which account it is; the
// role is read from the database every time, so it is never out of date and a token
// has nothing in it worth faking.
func (a *Auth) User(ctx context.Context, token string) (store.User, error) {
	var claims jwt.RegisteredClaims
	_, err := jwt.ParseWithClaims(token, &claims, func(*jwt.Token) (any, error) { return a.secret, nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithIssuer(issuer), jwt.WithExpirationRequired())
	if err != nil || claims.IssuedAt == nil {
		return store.User{}, ErrBadToken
	}
	user, credentials, err := a.users.UserByID(ctx, claims.Subject)
	if errors.Is(err, store.ErrNoUser) {
		return store.User{}, ErrBadToken
	}
	if err != nil {
		return store.User{}, err
	}
	if claims.IssuedAt.Before(credentials.PasswordChangedAt) {
		return store.User{}, ErrBadToken
	}
	return user, nil
}

// EnsureAdmin makes sure the admin from the server's settings exists with that
// password. If nothing changed since last time, nothing is written.
func (a *Auth) EnsureAdmin(ctx context.Context, email, name, password string) error {
	user, credentials, err := a.users.UserByEmail(ctx, email)
	if err != nil && !errors.Is(err, store.ErrNoUser) {
		return err
	}
	if err == nil && user.Role == store.RoleAdmin &&
		bcrypt.CompareHashAndPassword([]byte(credentials.PasswordHash), []byte(password)) == nil {
		return nil
	}
	hash, err := a.hash(ctx, password)
	if err != nil {
		return err
	}
	return a.users.SaveAdmin(ctx, email, name, hash, time.Now().Truncate(time.Second))
}
