package limit

import (
	"context"
	"crypto/rand"
	"time"

	"github.com/redis/go-redis/v9"
)

// Rate allows Max actions in any stretch of Window.
type Rate struct {
	Redis  *redis.Client
	Max    int
	Window time.Duration
}

// One step in Redis, so that messages reaching two servers at once are still counted one
// by one, by one clock. It keeps the times of the recent actions, and returns 0, or how many
// milliseconds until the oldest is far enough back.
var take = redis.NewScript(`
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local window = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) < tonumber(ARGV[1]) then
  redis.call('ZADD', KEYS[1], now, ARGV[3])
  redis.call('PEXPIRE', KEYS[1], window)
  return 0
end
return redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2] + window - now
`)

// Take counts an action. If there have been too many it is not counted, and wait says
// how long until the next one is allowed.
func (r *Rate) Take(ctx context.Context, key string) (wait time.Duration, err error) {
	ms, err := take.Run(ctx, r.Redis, []string{"krikbuzz:rate:" + key}, r.Max, r.Window.Milliseconds(), rand.Text()).Int64()
	return time.Duration(ms) * time.Millisecond, err
}
