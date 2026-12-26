package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

type ChatMessage struct {
	Type    string `json:"type"` // always "chat"
	ID      int64  `json:"id"`   // goes up with every message, but can skip numbers
	MatchID string `json:"matchId"`
	UserID  string `json:"userId"`
	Name    string `json:"name"`
	Text    string `json:"text"`
	TS      string `json:"ts"`
}

// AddMessage saves a chat message. Messages of one match are saved one at a time. That
// way they become visible in the order of their ids, and "everything after id 7" can never
// miss a 6 that was still being saved.
func (s *Store) AddMessage(ctx context.Context, matchID string, from User, text string) (ChatMessage, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	m := ChatMessage{Type: "chat", MatchID: matchID, UserID: from.ID, Name: from.Name, Text: text}
	batch := &pgx.Batch{} // sent together, these run as one transaction
	batch.Queue(`select pg_advisory_xact_lock('chat_messages'::regclass::oid::int, hashtext($1))`, matchID)
	batch.Queue(`insert into chat_messages (match_id, user_id, text) values ($1, $2, $3) returning id, created_at`,
		matchID, from.ID, text)
	results := s.pool.SendBatch(ctx, batch)
	if _, err := results.Exec(); err != nil {
		results.Close()
		return m, err
	}
	var at time.Time
	err := results.QueryRow().Scan(&m.ID, &at)
	if closed := results.Close(); err == nil {
		err = closed
	}
	m.TS = cricket.Timestamp(at)
	return m, err
}

const selectMessages = `
	select m.id, m.match_id, m.user_id::text, u.name, m.text, m.created_at
	from chat_messages m join users u on u.id = m.user_id `

func (s *Store) messages(ctx context.Context, rest string, args ...any) ([]ChatMessage, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, selectMessages+rest, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (ChatMessage, error) {
		m := ChatMessage{Type: "chat"}
		var at time.Time
		err := row.Scan(&m.ID, &m.MatchID, &m.UserID, &m.Name, &m.Text, &at)
		m.TS = cricket.Timestamp(at)
		return m, err
	})
}

// MessagesAfter returns the messages that follow id, oldest first.
func (s *Store) MessagesAfter(ctx context.Context, matchID string, id int64, limit int) ([]ChatMessage, error) {
	return s.messages(ctx, `where m.match_id = $1 and m.id > $2 order by m.id limit $3`, matchID, id, limit)
}

// LatestMessages returns the end of the conversation, oldest first.
func (s *Store) LatestMessages(ctx context.Context, matchID string, limit int) ([]ChatMessage, error) {
	return s.messages(ctx, `
		where m.id in (select id from chat_messages where match_id = $1 order by id desc limit $2)
		order by m.id`, matchID, limit)
}
