package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"math/big"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// CodeLife is how long an emailed code works.
const CodeLife = 10 * time.Minute

// NewCode makes the six digits we email to somebody.
func (a *Auth) NewCode(ctx context.Context, userID, purpose string) (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	code := fmt.Sprintf("%06d", n)
	return code, a.users.SaveCode(ctx, userID, purpose, a.codeHash(userID, purpose, code), CodeLife)
}

// codeHash needs our secret: there are only a million codes, so with a plain hash whoever
// could read the database could try them all.
func (a *Auth) codeHash(userID, purpose, code string) []byte {
	sum := hmac.New(sha256.New, a.secret)
	fmt.Fprintf(sum, "email code\n%s\n%s\n%s", purpose, userID, code)
	return sum.Sum(nil)
}

// ConfirmEmail returns store.ErrWrongCode unless this is the code we emailed.
func (a *Auth) ConfirmEmail(ctx context.Context, user store.User, code string) error {
	id, err := a.users.TryCode(ctx, user.Email, store.ToConfirm)
	if err != nil {
		return err
	}
	return a.users.ConfirmEmail(ctx, id, a.codeHash(id, store.ToConfirm, code))
}

// ResetPassword sets a new password for whoever has the code, and signs them in. Every
// other sign-in of the account ends.
func (a *Auth) ResetPassword(ctx context.Context, email, code, password string) (store.User, string, error) {
	fail := func(err error) (store.User, string, error) { return store.User{}, "", err }
	id, err := a.users.TryCode(ctx, email, store.ToReset)
	if err != nil {
		return fail(err)
	}
	codeHash := a.codeHash(id, store.ToReset, code)
	// bcrypt is slow on purpose, so only for the right code.
	if right, err := a.users.CodeIsRight(ctx, id, store.ToReset, codeHash); err != nil || !right {
		return fail(errors.Join(err, store.ErrWrongCode))
	}
	hash, err := a.hash(ctx, password)
	if err != nil {
		return fail(err)
	}
	// Tokens count in whole seconds, and one from this very second must not survive.
	now := time.Now().Truncate(time.Second).Add(time.Second)
	if err := a.users.ResetPassword(ctx, id, codeHash, hash, now); err != nil {
		return fail(err)
	}
	user, _, err := a.users.UserByID(ctx, id)
	if err != nil {
		return fail(err)
	}
	token, err := a.issue(id, now)
	return user, token, err
}
