package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// Moderator is somebody who may change the matches they were given, and no others.
type Moderator struct {
	ID      string   `json:"id"`
	Email   string   `json:"email"`
	Name    string   `json:"name"`
	Matches []string `json:"matches"`
}

// Moderators returns everyone the admin has added, by name.
func (s *Store) Moderators(ctx context.Context) ([]Moderator, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `
		select id::text, email, name, array(select match_id from match_moderators where user_id = users.id order by match_id)
		from users where role = 'moderator' order by lower(name), id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Moderator])
}

// AddModerator makes an account that exists into a moderator. An admin stays an admin, and
// whoever looks after a team goes on doing that.
func (s *Store) AddModerator(ctx context.Context, userID string) error {
	return s.setRole(ctx, userID, []string{RoleFan, RoleOwner}, RoleModerator)
}

// RemoveModerator takes the matches of a moderator away. They are a fan again or, if they look
// after a team, only that.
func (s *Store) RemoveModerator(ctx context.Context, userID string) error {
	return s.setRole(ctx, userID, []string{RoleModerator}, RoleOwner)
}

func (s *Store) setRole(ctx context.Context, userID string, from []string, to string) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `update users set role = $3 where id::text = $1 and role = any($2)`, userID, from, to)
		if err == nil && tag.RowsAffected() == 0 {
			err = ErrNoUser
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `delete from match_moderators where user_id::text = $1`, userID); err != nil {
			return err
		}
		return retireOwners(ctx, tx)
	})
}

// GiveMatches makes these the matches a moderator may change, and takes away all others.
// Matches that do not exist are left out.
func (s *Store) GiveMatches(ctx context.Context, userID string, matches []string) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var role string
		err := tx.QueryRow(ctx, `select role from users where id::text = $1 for update`, userID).Scan(&role)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && role != RoleModerator {
			return ErrNoUser
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `delete from match_moderators where user_id::text = $1`, userID); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `
			insert into match_moderators (match_id, user_id) select id, $1::text::uuid from matches where id = any($2)`, userID, matches)
		return err
	})
}

// MatchesOf returns the ids of the matches a moderator may change.
func (s *Store) MatchesOf(ctx context.Context, userID string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `select match_id from match_moderators where user_id::text = $1`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// Hire creates an account that has a role from the start.
func (s *Store) Hire(ctx context.Context, email, name, passwordHash, role string, now time.Time) (User, error) {
	return s.addUser(ctx, email, name, passwordHash, role, now)
}
