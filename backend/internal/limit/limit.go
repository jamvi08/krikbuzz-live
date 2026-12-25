// Package limit counts things in Redis, so that the count is shared by all servers.
package limit

import (
	"context"
	"time"

	"github.com/redis/go-redis/v9"
)

// Failures remembers how often something went wrong recently, such as a wrong
// password for one account from one address.
type Failures struct {
	Redis  *redis.Client
	Max    int64
	Window time.Duration // starts at the first failure
}

func (f *Failures) Blocked(ctx context.Context, key string) (bool, error) {
	n, err := f.Redis.Get(ctx, "krikbuzz:fail:"+key).Int64()
	if err == redis.Nil {
		return false, nil
	}
	return n >= f.Max, err
}

func (f *Failures) Add(ctx context.Context, key string) error {
	key = "krikbuzz:fail:" + key
	pipe := f.Redis.TxPipeline()
	pipe.Incr(ctx, key)
	pipe.ExpireNX(ctx, key, f.Window)
	_, err := pipe.Exec(ctx)
	return err
}

func (f *Failures) Clear(ctx context.Context, key string) error {
	return f.Redis.Del(ctx, "krikbuzz:fail:"+key).Err()
}
