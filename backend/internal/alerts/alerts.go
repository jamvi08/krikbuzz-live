// Package alerts tells phones that a wicket has fallen, and keeps the score on their lock
// screen after every over, even when the app is closed. The message goes through the maker
// of the browser (Google, Apple, Mozilla or Microsoft), locked with a key that only the
// phone has, so they cannot read it.
package alerts

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/SherClockHolmes/webpush-go"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const (
	// Last is how long alerts stay on after the fan last opened the app. The demo match
	// never ends, and nobody wants to be woken by it at night.
	Last = time.Hour
	// worthwhile is how long a message may wait for a phone that is switched off.
	worthwhile = 2 * time.Minute
	atOnce     = 50 // messages being sent at the same time
	patience   = 10 * time.Second
	maxAddress = 2000
)

// services are the browser makers' own servers; a name with a dot in front stands for
// everything below it. Phones tell us where to send their alerts, so without this list
// anyone could make our server call any address they like.
var services = []string{
	"fcm.googleapis.com", "jmt17.google.com", ".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com",
}

// Directory knows which phones want alerts: Postgres in real life.
type Directory interface {
	Phones(ctx context.Context, matchID string, oversOnly bool) ([]store.Phone, error)
	RemovePhone(ctx context.Context, matchID, endpoint string) error
}

// Message is what the phone shows.
type Message struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	// Quiet is for the score after an over: no sound, and only for phones that want it.
	Quiet bool `json:"quiet"`
	// Seq is the ball it is about. The phone uses it to clear away what is older.
	Seq int `json:"seq"`
	// Match is the one it is about: a tap on the message opens it.
	Match string `json:"match"`
}

type Alerts struct {
	// PublicKey is what a browser needs to accept alerts from us and nobody else.
	PublicKey string
	// AnyService lets phones be reached at any address. Only for tests.
	AnyService bool

	matchID          string
	match            func() *cricket.Match // as it is set up now
	phones           Directory
	private, contact string
	client           *http.Client
	queue            chan Message
}

// New needs our private key (32 random bytes in base64url), and a link or an email address
// where the browser makers can reach whoever runs this server.
func New(matchID string, match func() *cricket.Match, phones Directory, privateKey, contact string) (*Alerts, error) {
	raw, err := base64.RawURLEncoding.DecodeString(privateKey)
	if err != nil {
		return nil, errors.New("VAPID_PRIVATE_KEY is not base64url")
	}
	key, err := ecdh.P256().NewPrivateKey(raw)
	if err != nil {
		return nil, errors.New("VAPID_PRIVATE_KEY is not a valid key of 32 bytes")
	}
	return &Alerts{
		PublicKey: base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()),
		matchID:   matchID, match: match, phones: phones, private: privateKey, contact: contact,
		client: &http.Client{Timeout: patience, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse // a listed service may not send us somewhere else
		}},
		queue: make(chan Message, 16),
	}, nil
}

// Check says what is wrong with what a phone sent us, if anything.
func (a *Alerts) Check(p store.Phone) error {
	address, err := url.Parse(p.Endpoint)
	if err != nil || len(p.Endpoint) > maxAddress || !a.AnyService && !known(address) {
		return errors.New("alerts cannot be sent to this browser")
	}
	key, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(p.P256dh, "="))
	if err == nil {
		_, err = ecdh.P256().NewPublicKey(key)
	}
	secret, err2 := base64.RawURLEncoding.DecodeString(strings.TrimRight(p.Auth, "="))
	if err != nil || err2 != nil || len(secret) != 16 {
		return errors.New("the keys of this browser are not valid")
	}
	return nil
}

func known(address *url.URL) bool {
	if address.Scheme != "https" || address.User != nil || address.Port() != "" {
		return false
	}
	for _, name := range services {
		if address.Host == name || name[0] == '.' && strings.HasSuffix(address.Host, name) {
			return true
		}
	}
	return false
}

// Bowled is told about every ball bowled by this server. It never waits. Only the server
// that bowls hears of a wicket this way, so nobody is alerted twice.
func (a *Alerts) Bowled(b *cricket.Ball, after *cricket.State) {
	var m Message
	switch {
	case b.Wicket != nil:
		m = wicket(a.match(), b, after)
	case after.OverEnded():
		m = over(a.match(), b, after)
	default:
		return
	}
	m.Match = a.matchID
	select {
	case a.queue <- m:
	default:
		slog.Warn("too many alerts are waiting, one was left out", "seq", b.Seq)
	}
}

func wicket(m *cricket.Match, b *cricket.Ball, after *cricket.State) Message {
	inn := after.Current()
	var out cricket.BatterLine
	for _, line := range inn.Batters {
		if line.Name == b.Wicket.Player {
			out = line
		}
	}
	message := Message{
		Title: fmt.Sprintf("Wicket! %s is out for %d", out.Name, out.Runs),
		Body: fmt.Sprintf("%s %d/%d after %s overs. %s was %s.",
			m.Team(inn.Batting).Name, b.Score.Runs, b.Score.Wickets, b.Score.Overs, out.Name, out.Out),
		Seq: b.Seq,
	}
	if after.Result != "" {
		message.Body += fmt.Sprintf(" %s.", after.Result)
	}
	return message
}

// over is the scoreboard after an over, in the few lines a lock screen has room for.
func over(m *cricket.Match, b *cricket.Ball, after *cricket.State) Message {
	inn := after.Current()
	lines := []string{Standing(m, after)}
	if !inn.Done {
		var batting []string
		for _, line := range inn.Batters {
			if line.Out == nil {
				batting = append(batting, fmt.Sprintf("%s %d (%d)", line.Name, line.Runs, line.Balls))
			}
		}
		lines = append(lines, strings.Join(batting, ", "))
	}
	lines = append(lines, fmt.Sprintf("Over %d: %s", inn.Over.Number, strings.Join(inn.Over.Balls, " ")))
	return Message{
		Title: fmt.Sprintf("%s %d/%d (%s)", m.Team(inn.Batting).Short, b.Score.Runs, b.Score.Wickets, b.Score.Overs),
		Body:  strings.Join(lines, "\n"), Quiet: true, Seq: b.Seq,
	}
}

// Standing says where the match is, in a few words.
func Standing(m *cricket.Match, s *cricket.State) string {
	inn := s.Current()
	switch {
	case s.Result != "":
		return string(s.Result)
	case inn.Target != nil:
		return fmt.Sprintf("Need %d from %s", *inn.Target-inn.Runs, cricket.Plural(m.Overs*6-inn.Balls, "ball"))
	case inn.Done:
		return fmt.Sprintf("%s need %d to win", m.Team(inn.Bowling).Name, inn.Runs+1)
	}
	return fmt.Sprintf("Run rate %.2f", cricket.RunRate(inn.Runs, inn.Balls))
}

// Run sends alerts until ctx ends.
func (a *Alerts) Run(ctx context.Context) {
	for {
		select {
		case m := <-a.queue:
			a.send(ctx, m)
		case <-ctx.Done():
			return
		}
	}
}

func (a *Alerts) send(ctx context.Context, m Message) {
	phones, err := a.phones.Phones(ctx, a.matchID, m.Quiet)
	if err != nil {
		slog.Error("no alerts sent: the phones could not be read", "err", err)
		return
	}
	body, err := json.Marshal(m)
	if err != nil {
		slog.Error("no alerts sent", "err", err)
		return
	}
	body = slices.Clip(body) // the library writes into any room left behind the text, and all senders share it
	var senders sync.WaitGroup
	next := make(chan store.Phone)
	for range min(atOnce, len(phones)) {
		senders.Go(func() {
			for p := range next {
				if err := a.tell(ctx, p, body); err != nil && ctx.Err() == nil {
					slog.Warn("alert not delivered", "err", err)
				}
			}
		})
	}
	for _, p := range phones {
		next <- p
	}
	close(next)
	senders.Wait()
}

func (a *Alerts) tell(ctx context.Context, p store.Phone, body []byte) error {
	res, err := webpush.SendNotificationWithContext(ctx, body,
		&webpush.Subscription{Endpoint: p.Endpoint, Keys: webpush.Keys{P256dh: p.P256dh, Auth: p.Auth}},
		&webpush.Options{
			HTTPClient: a.client, VAPIDPublicKey: a.PublicKey, VAPIDPrivateKey: a.private, Subscriber: a.contact,
			TTL: int(worthwhile.Seconds()), Urgency: webpush.UrgencyHigh,
			// Of those still waiting for a phone, it gets only the last. Apple refuses the whole
			// message if this is not base64url: "score" is, by its length, not.
			Topic: "latest-score",
		})
	if err != nil {
		if inner := (*url.Error)(nil); errors.As(err, &inner) {
			err = inner.Err // the rest has the phone's address in it, which has no place in a log
		}
		return err
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone:
		// The fan took back the permission, or removed the app.
		return a.phones.RemovePhone(ctx, a.matchID, p.Endpoint)
	case res.StatusCode >= 300:
		why, _ := io.ReadAll(io.LimitReader(res.Body, 200))
		return fmt.Errorf("%s answered %s: %s", res.Request.URL.Host, res.Status, why)
	}
	return nil
}
