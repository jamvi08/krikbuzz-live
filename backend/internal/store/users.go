package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	RoleFan       = "fan"
	RoleOwner     = "owner"     // looks after teams
	RoleModerator = "moderator" // may change the matches they were given, and can look after teams too
	RoleAdmin     = "admin"
)

const uniqueViolation = "23505" // what Postgres calls "there is one already"

var (
	ErrEmailTaken = errors.New("that email already has an account")
	ErrNoUser     = errors.New("no such user")
)

// User is what the app may show. The password hash is deliberately not part of it,
// so it cannot end up in a reply by accident.
type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
	Role  string `json:"role"`
	// Confirmed: they have shown that the email is theirs. Nothing depends on it.
	Confirmed bool `json:"confirmed"`
}

// Credentials are for checking a login and never leave the server.
type Credentials struct {
	PasswordHash      string
	PasswordChangedAt time.Time
}

const selectUser = `select id::text, email, name, role, email_confirmed, password_hash, password_changed_at from users `

func (s *Store) user(ctx context.Context, where string, arg any) (User, Credentials, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	var u User
	var c Credentials
	err := s.pool.QueryRow(ctx, selectUser+where, arg).
		Scan(&u.ID, &u.Email, &u.Name, &u.Role, &u.Confirmed, &c.PasswordHash, &c.PasswordChangedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrNoUser
	}
	return u, c, err
}

// UserByEmail expects the email in lower case, the way it is stored.
func (s *Store) UserByEmail(ctx context.Context, email string) (User, Credentials, error) {
	return s.user(ctx, `where email = $1`, email)
}

func (s *Store) UserByID(ctx context.Context, id string) (User, Credentials, error) {
	return s.user(ctx, `where id::text = $1`, id)
}

// AddFan creates an account. There is no way to ask for another role here.
func (s *Store) AddFan(ctx context.Context, email, name, passwordHash string, now time.Time) (User, error) {
	return s.addUser(ctx, email, name, passwordHash, RoleFan, now)
}

func (s *Store) addUser(ctx context.Context, email, name, passwordHash, role string, now time.Time) (User, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	u := User{Email: email, Name: name, Role: role}
	err := s.pool.QueryRow(ctx, `
		insert into users (email, name, password_hash, password_changed_at, role)
		values ($1, $2, $3, $4, $5) returning id::text`,
		email, name, passwordHash, now, u.Role).Scan(&u.ID)
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok && pgErr.Code == uniqueViolation {
		return User{}, ErrEmailTaken // the database decides, so two signups at once cannot both win
	}
	return u, err
}

// SaveAdmin creates the admin, or resets their password and role if the email is
// already there. Anyone signed in with that account is signed out.
func (s *Store) SaveAdmin(ctx context.Context, email, name, passwordHash string, now time.Time) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	_, err := s.pool.Exec(ctx, `
		insert into users (email, name, password_hash, password_changed_at, role)
		values ($1, $2, $3, $4, $5)
		on conflict (email) do update set
		  password_hash = excluded.password_hash,
		  password_changed_at = excluded.password_changed_at,
		  role = excluded.role`,
		email, name, passwordHash, now, RoleAdmin)
	return err
}
