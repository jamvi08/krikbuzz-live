package live

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

const (
	ballChannel = "krikbuzz:balls"
	// These carry only the id of the match that has something new.
	chatChannel  = "krikbuzz:chat"
	storyChannel = "krikbuzz:stories"
	watchedKey   = "krikbuzz:watched"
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

// StorySaved tells every server to look for new commentary.
func (r *Redis) StorySaved(ctx context.Context, matchID string) error {
	return r.Client.Publish(ctx, storyChannel, matchID).Err()
}

const watchedFor = 30 * time.Second

// Watch keeps a note in Redis while this server has fans, until ctx ends.
func (r *Redis) Watch(ctx context.Context, hub *Hub) {
	for check := time.NewTicker(watchedFor / 15); ; {
		if hub.Fans() > 0 {
			r.Client.Set(ctx, watchedKey, "yes", watchedFor) // at worst, others spare the AI
		}
		select {
		case <-check.C:
		case <-ctx.Done():
			check.Stop()
			return
		}
	}
}

// Watched reports whether any server has had fans in the last half minute.
func (r *Redis) Watched(ctx context.Context, hub *Hub) bool {
	return hub.Fans() > 0 || r.Client.Exists(ctx, watchedKey).Val() > 0
}

// Listen hands every published ball to its feed, and passes on news of the rest, until
// ctx ends. The library reconnects by itself if Redis goes away and comes back.
func (r *Redis) Listen(ctx context.Context, feeds map[string]*Feed) {
	sub := r.Client.Subscribe(ctx, ballChannel, chatChannel, storyChannel)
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
			if message.Channel != ballChannel {
				if feed := feeds[message.Payload]; feed != nil && message.Channel == chatChannel {
					feed.Chat.Nudge()
				} else if feed != nil {
					feed.Writing.Nudge()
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
