package cards

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	// AppID is the app that the cards belong to: see app/app.json.
	AppID    = "live.hyperfluid.krikbuzz"
	patience = 10 * time.Second
	// tokenAge is when we sign a new token. Apple wants one that is younger than an hour, and
	// not more than one every 20 minutes.
	tokenAge = 40 * time.Minute
)

// ErrNoChannel means that Apple does not know the channel any more.
var ErrNoChannel = errors.New("Apple does not know this channel")

// Apple carries the cards to the iPhones. It has a channel for each match: a phone listens to
// it by itself, and we send every change once.
type Apple struct {
	keyID, teamID string
	key           *ecdsa.PrivateKey
	client        *http.Client
	manage, send  string // where channels are made, and where the messages go

	mu     sync.Mutex
	token  string
	signed time.Time
}

// NewApple takes the push key of an Apple developer account: the .p8 file in base64, so that it
// fits on one line. url is only for tests, which have an Apple of their own.
func NewApple(key, keyID, teamID, url string) (*Apple, error) {
	file, err := base64.StdEncoding.DecodeString(strings.Join(strings.Fields(key), ""))
	if err != nil {
		return nil, errors.New("APPLE_PUSH_KEY is not base64")
	}
	private, err := jwt.ParseECPrivateKeyFromPEM(file)
	if err != nil {
		return nil, errors.New("APPLE_PUSH_KEY is not the .p8 file of a key")
	}
	if len(keyID) != 10 || len(teamID) != 10 {
		return nil, errors.New("APPLE_PUSH_KEY_ID and APPLE_TEAM_ID have 10 characters each")
	}
	a := &Apple{
		keyID: keyID, teamID: teamID, key: private, client: &http.Client{Timeout: patience},
		manage: "https://api-manage-broadcast.push.apple.com:2196", send: "https://api.push.apple.com",
	}
	if url != "" {
		a.manage, a.send = url, url
	}
	return a, nil
}

// Open makes a new channel and returns its id. Nothing is kept there for phones that are
// offline: Apple asks for that with scores, and lets us send more in return.
func (a *Apple) Open(ctx context.Context) (string, error) {
	head, err := a.post(ctx, a.manage+"/1/apps/"+AppID+"/channels", nil,
		map[string]any{"message-storage-policy": 0, "push-type": "LiveActivity"})
	if err != nil {
		return "", err
	}
	if channel := head.Get("apns-channel-id"); channel != "" {
		return channel, nil
	}
	return "", errors.New("Apple made a channel without an id")
}

// Tell sends a card to everybody who listens to the channel. A loud one arrives at once, but
// Apple allows only so many of them in an hour.
func (a *Apple) Tell(ctx context.Context, channel string, card Card, loud bool, now time.Time) error {
	aps := map[string]any{"timestamp": now.Unix(), "event": "update", "content-state": card}
	switch {
	case card.Over:
		aps["event"], aps["dismissal-date"] = "end", now.Add(afterwards).Unix()
	case card.Live:
		aps["stale-date"] = now.Add(Fresh).Unix()
	}
	priority := 5
	if loud {
		priority = 10
	}
	_, err := a.post(ctx, a.send+"/4/broadcasts/apps/"+AppID, map[string]string{
		"apns-channel-id": channel, "apns-push-type": "liveactivity",
		"apns-expiration": "0", "apns-priority": strconv.Itoa(priority),
	}, map[string]any{"aps": aps})
	return err
}

func (a *Apple) post(ctx context.Context, url string, head map[string]string, body any) (http.Header, error) {
	data, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	token, err := a.pass()
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("authorization", "bearer "+token)
	req.Header.Set("content-type", "application/json")
	for name, value := range head {
		req.Header.Set(name, value)
	}
	res, err := a.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	said, _ := io.ReadAll(io.LimitReader(res.Body, 1000))
	if res.StatusCode < 300 {
		return res.Header, nil
	}
	var answer struct{ Reason string }
	if json.Unmarshal(said, &answer); strings.Contains(answer.Reason, "Channel") && head != nil {
		return nil, fmt.Errorf("%w (%s)", ErrNoChannel, answer.Reason)
	}
	return nil, fmt.Errorf("Apple answered %s: %s", res.Status, said)
}

// pass is what tells Apple who we are.
func (a *Apple) pass() (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.token != "" && time.Since(a.signed) < tokenAge {
		return a.token, nil
	}
	now := time.Now()
	token := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.MapClaims{"iss": a.teamID, "iat": now.Unix()})
	token.Header["kid"] = a.keyID
	signed, err := token.SignedString(a.key)
	if err != nil {
		return "", err
	}
	a.token, a.signed = signed, now
	return signed, nil
}
