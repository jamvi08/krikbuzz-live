package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// CardChannel returns where the cards of a match listen, or "" if nobody asked for one within
// that time.
func (s *Store) CardChannel(ctx context.Context, matchID string, within time.Duration) (string, error) {
	return s.channel(ctx, `select channel from cards where match_id = $1 and asked > now() - $2::interval`, matchID, within)
}

// AskCard notes that a phone wants a card, and returns its channel, or "" if there is none yet.
func (s *Store) AskCard(ctx context.Context, matchID string) (string, error) {
	return s.channel(ctx, `update cards set asked = now() where match_id = $1 returning channel`, matchID)
}

// SaveCard keeps a new channel, and returns the one that counts: another phone can have been faster.
func (s *Store) SaveCard(ctx context.Context, matchID, channel string) (string, error) {
	return s.channel(ctx, `
		insert into cards (match_id, channel) values ($1, $2)
		on conflict (match_id) do update set asked = now() returning channel`, matchID, channel)
}

func (s *Store) channel(ctx context.Context, query string, args ...any) (channel string, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err = s.pool.QueryRow(ctx, query, args...).Scan(&channel)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return channel, err
}

// EndCards notes that no card is left of those that were asked for before that moment.
func (s *Store) EndCards(ctx context.Context, matchID string, before time.Time) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	_, err := s.pool.Exec(ctx, `update cards set asked = '-infinity' where match_id = $1 and asked < $2`, matchID, before)
	return err
}

// ForgetCard drops a channel that Apple does not know any more.
func (s *Store) ForgetCard(ctx context.Context, matchID, channel string) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	_, err := s.pool.Exec(ctx, `delete from cards where match_id = $1 and channel = $2`, matchID, channel)
	return err
}
