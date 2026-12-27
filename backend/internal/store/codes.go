package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// What an emailed code is for.
const (
	ToConfirm = "confirm" // that the email is theirs
	ToReset   = "reset"   // a forgotten password
)

// maxTries is how often somebody may guess at one code.
const maxTries = 5

// ErrWrongCode also means that the code is too old, was used, or was guessed at too often.
var ErrWrongCode = errors.New("wrong or expired code")

// SaveCode replaces the last code for this purpose.
func (s *Store) SaveCode(ctx context.Context, userID, purpose string, hash []byte, life time.Duration) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	_, err := s.pool.Exec(ctx, `
		insert into email_codes (user_id, purpose, code_hash, expires_at)
		values ($1, $2, $3, now() + make_interval(secs => $4))
		on conflict (user_id, purpose) do update set
		  code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0`,
		userID, purpose, hash, life.Seconds())
	return err
}

// TryCode counts a try, before anyone looks at whether it is right: many at once are counted
// one by one, so none is free. It returns whose code it is.
func (s *Store) TryCode(ctx context.Context, email, purpose string) (userID string, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err = s.pool.QueryRow(ctx, `
		update email_codes c set tries = tries + 1 from users u
		where u.id = c.user_id and u.email = $1 and c.purpose = $2 and c.expires_at > now() and c.tries < $3
		returning u.id::text`, email, purpose, maxTries).Scan(&userID)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrWrongCode
	}
	return userID, err
}

// useCode takes a code away and does something for it, both or neither, so it works only once.
func (s *Store) useCode(ctx context.Context, userID, purpose string, hash []byte, then string, args ...any) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	done, err := s.pool.Exec(ctx, `
		with used as (
		  delete from email_codes where user_id::text = $1 and purpose = $2 and code_hash = $3 returning user_id
		)
		update users set email_confirmed = true`+then+` from used where users.id = used.user_id`,
		append([]any{userID, purpose, hash}, args...)...)
	if err == nil && done.RowsAffected() == 0 {
		err = ErrWrongCode
	}
	return err
}

// ConfirmEmail remembers that the email is theirs, if the code is right.
func (s *Store) ConfirmEmail(ctx context.Context, userID string, codeHash []byte) error {
	return s.useCode(ctx, userID, ToConfirm, codeHash, "")
}

// CodeIsRight looks without using the code.
func (s *Store) CodeIsRight(ctx context.Context, userID, purpose string, hash []byte) (right bool, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err = s.pool.QueryRow(ctx, `
		select exists (select from email_codes where user_id::text = $1 and purpose = $2 and code_hash = $3)`,
		userID, purpose, hash).Scan(&right)
	return right, err
}

// ResetPassword changes the password if the code is right, and signs the account out
// everywhere. Whoever has the code also has the mailbox, so that is confirmed too.
func (s *Store) ResetPassword(ctx context.Context, userID string, codeHash []byte, passwordHash string, now time.Time) error {
	return s.useCode(ctx, userID, ToReset, codeHash, `, password_hash = $4, password_changed_at = $5`, passwordHash, now)
}
