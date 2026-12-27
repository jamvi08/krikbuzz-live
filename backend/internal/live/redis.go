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
	matchChannel = "krikbuzz:matches"
	watchedKey   = "krikbuzz:watched:"
	turnKey      = "krikbuzz:turn:"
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

// MatchChanged tells every server to look at how the matches are set up.
func (r *Redis) MatchChanged(ctx context.Context, matchID string) error {
	return r.Client.Publish(ctx, matchChannel, matchID).Err()
}

const watchedFor = 30 * time.Second

// Rooms are the matches that this server has open.
type Rooms interface {
	Feed(matchID string) *Feed // nil if there is none
	Feeds() []*Feed
	Changed() // there is news about how a match is set up
}

// Watch keeps a note in Redis of the matches that have fans on this server, until ctx ends.
func (r *Redis) Watch(ctx context.Context, rooms Rooms) {
	for check := time.NewTicker(watchedFor / 15); ; {
		for _, feed := range rooms.Feeds() {
			if feed.Fans() > 0 {
				r.Client.Set(ctx, watchedKey+feed.ID, "yes", watchedFor) // at worst, others spare the AI
			}
		}
		select {
		case <-check.C:
		case <-ctx.Done():
			check.Stop()
			return
		}
	}
}

// Watched reports whether a match has had fans on any server in the last half minute.
func (r *Redis) Watched(ctx context.Context, feed *Feed) bool {
	return feed.Fans() > 0 || r.Client.Exists(ctx, watchedKey+feed.ID).Val() > 0
}

// takeTurn keeps the turn of whoever has it, or gives it to whoever asks first.
var takeTurn = redis.NewScript(`
	local has = redis.call('get', KEYS[1])
	if has and has ~= ARGV[1] then return 0 end
	redis.call('set', KEYS[1], ARGV[1], 'px', ARGV[2])
	return 1`)

// Turn says whether this server is the one that does a job now. It stays so until it has not
// asked for that long. Without Redis everybody does it: twice is better than never.
func (r *Redis) Turn(ctx context.Context, job, serverID string, hold time.Duration) bool {
	mine, err := takeTurn.Run(ctx, r.Client, []string{turnKey + job}, serverID, hold.Milliseconds()).Int()
	return err != nil || mine == 1
}

// Listen hands every published ball to its feed, and passes on news of the rest, until
// ctx ends. The library reconnects by itself if Redis goes away and comes back.
func (r *Redis) Listen(ctx context.Context, rooms Rooms) {
	sub := r.Client.Subscribe(ctx, ballChannel, chatChannel, storyChannel, matchChannel)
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
			switch message.Channel {
			case ballChannel:
				ballCame(ctx, rooms, message.Payload)
			case matchChannel:
				rooms.Changed()
			default:
				if feed := rooms.Feed(message.Payload); feed != nil && message.Channel == chatChannel {
					feed.Chat.Nudge()
				} else if feed != nil {
					feed.Writing.Nudge()
				}
			}
		}
	}
}

func ballCame(ctx context.Context, rooms Rooms, payload string) {
	var b cricket.Ball
	if err := json.Unmarshal([]byte(payload), &b); err != nil {
		slog.Error("unreadable ball from Redis", "err", err)
		return
	}
	feed := rooms.Feed(b.MatchID)
	if feed == nil {
		return
	}
	if err := feed.Add(ctx, b); err != nil && ctx.Err() == nil {
		slog.Error("ball from Redis not added", "match", b.MatchID, "seq", b.Seq, "err", err)
	}
}
