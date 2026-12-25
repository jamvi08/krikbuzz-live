package live

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

const ballChannel = "krikbuzz:balls"

// Redis carries balls between servers. It is only a messenger: nothing is stored in
// it, and a message it loses is found in Postgres by the gap it leaves in seq.
type Redis struct{ client *redis.Client }

func OpenRedis(url string) (*Redis, error) {
	opts, err := redis.ParseURL(url)
	if err != nil {
		return nil, err
	}
	// Give up quickly: a ball that is late is found in Postgres instead.
	opts.DialTimeout = 500 * time.Millisecond
	opts.WriteTimeout = 500 * time.Millisecond
	opts.ReadTimeout = 500 * time.Millisecond
	opts.DialerRetries = 1
	opts.MaxRetries = -1
	return &Redis{redis.NewClient(opts)}, nil
}

func (r *Redis) Close() error { return r.client.Close() }

func (r *Redis) Publish(ctx context.Context, d Delivery) error {
	return r.client.Publish(ctx, ballChannel, d.JSON).Err()
}

// Listen hands every published ball to its feed until ctx ends. The library
// reconnects by itself if Redis goes away and comes back.
func (r *Redis) Listen(ctx context.Context, feeds map[string]*Feed) {
	sub := r.client.Subscribe(ctx, ballChannel)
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
