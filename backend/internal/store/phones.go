package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// Phone is a browser that asked for alerts, by the address and keys it gave us.
type Phone struct {
	Endpoint, P256dh, Auth string
	Overs                  bool // it wants the score after every over too
}

// phonesPerFan is how many phones one fan can have alerts on; the oldest makes room.
const phonesPerFan = 10

// SavePhone turns alerts on for a phone, or keeps them on, and returns when they pause.
func (s *Store) SavePhone(ctx context.Context, matchID, userID string, p Phone, last time.Duration) (until time.Time, err error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `
			insert into push_subscriptions (match_id, endpoint, user_id, p256dh, auth, until, overs)
			values ($1, $2, $3, $4, $5, now() + $6::interval, $7)
			on conflict (match_id, endpoint) do update
			set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, until = excluded.until, overs = excluded.overs
			returning until`, matchID, p.Endpoint, userID, p.P256dh, p.Auth, last, p.Overs).Scan(&until); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `
			delete from push_subscriptions where match_id = $1 and endpoint in (
			  select endpoint from push_subscriptions where match_id = $1 and user_id = $2
			  order by until desc, endpoint offset $3)`, matchID, userID, phonesPerFan)
		return err
	})
	return until, err
}

// RemovePhone turns alerts off for a phone.
func (s *Store) RemovePhone(ctx context.Context, matchID, endpoint string) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	_, err := s.pool.Exec(ctx, `delete from push_subscriptions where match_id = $1 and endpoint = $2`, matchID, endpoint)
	return err
}

// Phones returns the phones to alert now: all of them, or only those that want every over.
func (s *Store) Phones(ctx context.Context, matchID string, oversOnly bool) ([]Phone, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx,
		`select endpoint, p256dh, auth, overs from push_subscriptions
		where match_id = $1 and until > now() and (overs or not $2)`, matchID, oversOnly)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Phone])
}
