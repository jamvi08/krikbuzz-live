// The Krikbuzz Live server.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/app"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server failed", "err", err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// The limit is a ball every 3 seconds; the margin covers a slow save.
	interval, err := strconv.Atoi(env("BALL_INTERVAL_MS", "2500"))
	if err != nil || interval <= 0 {
		return fmt.Errorf("BALL_INTERVAL_MS must be a number of milliseconds, not %q", os.Getenv("BALL_INTERVAL_MS"))
	}
	server, err := app.Start(ctx, app.Config{
		Addr:         env("ADDR", "localhost:8080"),
		DatabaseURL:  env("DATABASE_URL", "postgres://localhost:5432/krikbuzz"),
		RedisURL:     env("REDIS_URL", "redis://localhost:6379/0"),
		BallInterval: time.Duration(interval) * time.Millisecond,

		// These have no defaults: a secret that is in the code is not a secret.
		JWTSecret:     os.Getenv("JWT_SECRET"),
		AdminEmail:    os.Getenv("ADMIN_EMAIL"),
		AdminPassword: os.Getenv("ADMIN_PASSWORD"),
		GroqKey:       os.Getenv("GROQ_API_KEY"),
		GeminiKey:     os.Getenv("GEMINI_API_KEY"),
		AlertKey:      os.Getenv("VAPID_PRIVATE_KEY"),
		AlertContact:  env("VAPID_CONTACT", "alerts@example.com"),
		AppleKey:      os.Getenv("APPLE_PUSH_KEY"),
		AppleKeyID:    os.Getenv("APPLE_PUSH_KEY_ID"),
		AppleTeamID:   os.Getenv("APPLE_TEAM_ID"),
		MailKey:       os.Getenv("MAILGUN_API_KEY"),
		MailDomain:    os.Getenv("MAILGUN_DOMAIN"),
		MailURL:       os.Getenv("MAILGUN_URL"),
		ClientHeader:  os.Getenv("CLIENT_IP_HEADER"),
	})
	if err != nil {
		return err
	}
	if os.Getenv("GROQ_API_KEY") == "" {
		slog.Warn("GROQ_API_KEY is not set: chat is checked by a word list only")
	}
	if os.Getenv("GEMINI_API_KEY") == "" {
		slog.Warn("GEMINI_API_KEY is not set: no commentary is written live, it all comes from the collection")
	}
	if os.Getenv("VAPID_PRIVATE_KEY") == "" {
		slog.Warn("VAPID_PRIVATE_KEY is not set: there are no wicket alerts")
	}
	if os.Getenv("APPLE_PUSH_KEY") == "" {
		slog.Warn("APPLE_PUSH_KEY is not set: there is no score on the lock screens of iPhones")
	}
	if os.Getenv("MAILGUN_API_KEY") == "" || os.Getenv("MAILGUN_DOMAIN") == "" {
		slog.Warn("MAILGUN_API_KEY or MAILGUN_DOMAIN is not set: no emails, so nobody can reset a forgotten password")
	}
	slog.Info("Krikbuzz Live is up", "address", "http://"+server.Addr)
	<-ctx.Done()
	stop() // a second Ctrl+C now ends the program at once
	return server.Close()
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}
