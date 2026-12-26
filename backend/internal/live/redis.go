package live

import (
	"context"
	"encoding/json"
	"log/slog"

	"github.com/redis/go-redis/v9"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

const (
	ballChannel = "krikbuzz:balls"
	chatChannel = "krikbuzz:chat" // carries only the id of the match that has a new message
)

// Redis carries news between servers. It is only a messenger: no ball or chat message is
// stored in it, and whatever it loses is found in Postgres.
type Redis struct{ Client *redis.Client }

func (r *Redis) Publish(ctx context.Context, d Delivery) error {
	return r.Client.Publish(ctx, ballChannel, d.JSON).Err()
}

// ChatSaved tells every server to look for a new message.
func (r *Redis) ChatSaved(ctx context.Context, matchID string) error {
	return r.Client.Publish(ctx, chatChannel, matchID).Err()
}

// Listen hands every published ball to its feed, and passes on news of the chat, until
// ctx ends. The library reconnects by itself if Redis goes away and comes back.
func (r *Redis) Listen(ctx context.Context, feeds map[string]*Feed) {
	sub := r.Client.Subscribe(ctx, ballChannel, chatChannel)
	defer sub.Close()
	messages := sub.Channel()
	for {
		select {
		case <-ctx.Done():
			return
		case message, open := <-messages:
			if !open {
				return
			}
			if message.Channel == chatChannel {
				if feed := feeds[message.Payload]; feed != nil {
					feed.Chat.Nudge()
				}
				continue
			}
			var b cricket.Ball
			if err := json.Unmarshal([]byte(message.Payload), &b); err != nil {
				slog.Error("unreadable ball from Redis", "err", err)
				continue
			}
			feed := feeds[b.MatchID]
			if feed == nil {
				continue
			}
			if err := feed.Add(ctx, b); err != nil && ctx.Err() == nil {
				slog.Error("ball from Redis not added", "seq", b.Seq, "err", err)
			}
		}
	}
}
