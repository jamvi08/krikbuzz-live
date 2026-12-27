package alerts

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	random "math/rand/v2"
	"strings"
	"testing"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

var encode = base64.RawURLEncoding.EncodeToString

func newAlerts(t *testing.T) *Alerts {
	t.Helper()
	key := make([]byte, 32)
	rand.Read(key)
	a, err := New("demo", cricket.DemoMatch, nil, encode(key), "alerts@example.com")
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func TestOnlyBrowserMakersAreCalled(t *testing.T) {
	a := newAlerts(t)
	phone := store.Phone{P256dh: a.PublicKey, Auth: encode(make([]byte, 16))}
	for address, fine := range map[string]bool{
		"https://fcm.googleapis.com/fcm/send/abc:def":              true,
		"https://updates.push.services.mozilla.com/wpush/v2/gAAAA": true,
		"https://web.push.apple.com/QGuW":                          true,
		"https://wns2-pn1p.notify.windows.com/w/?token=BQYAAA%3d":  true,
		"http://fcm.googleapis.com/fcm/send/abc":                   false,
		"https://localhost/x":                                      false,
		"https://169.254.169.254/latest/meta-data":                 false,
		"https://fcm.googleapis.com.evil.example/x":                false,
		"https://evil.example/https://fcm.googleapis.com/":         false,
		"https://evil-push.apple.com/x":                            false,
		"https://fcm.googleapis.com:8443/x":                        false,
		"https://fcm.googleapis.com@evil.example/x":                false,
		"https://a@fcm.googleapis.com/x":                           false,
		"https://fcm.googleapis.com/" + strings.Repeat("x", 2000):  false,
		"": false, "x": false, "https://": false, "https://%zz": false,
	} {
		phone.Endpoint = address
		if err := a.Check(phone); (err == nil) != fine {
			t.Errorf("%.60q: %v", address, err)
		}
	}
}

func TestBrokenKeysAreRefused(t *testing.T) {
	a := newAlerts(t)
	auth := encode(make([]byte, 16))
	for name, p := range map[string]store.Phone{
		"no keys":           {},
		"not base64":        {P256dh: "!!!", Auth: auth},
		"not on the curve":  {P256dh: encode(append([]byte{4}, make([]byte, 64)...)), Auth: auth},
		"short secret":      {P256dh: a.PublicKey, Auth: encode(make([]byte, 8))},
		"secret not base64": {P256dh: a.PublicKey, Auth: "!!!"},
	} {
		p.Endpoint = "https://web.push.apple.com/x"
		if a.Check(p) == nil {
			t.Error(name, "was accepted")
		}
	}
	// Some browsers pad their base64.
	if err := a.Check(store.Phone{Endpoint: "https://web.push.apple.com/x", P256dh: a.PublicKey + "=", Auth: auth + "=="}); err != nil {
		t.Error(err)
	}
}

func TestOurKey(t *testing.T) {
	key, _ := ecdh.P256().GenerateKey(rand.Reader)
	a, err := New("", nil, nil, encode(key.Bytes()), "")
	if err != nil || a.PublicKey != encode(key.PublicKey().Bytes()) {
		t.Error(a, err)
	}
	for _, bad := range []string{"", "x", "!!", encode(make([]byte, 32)), encode(make([]byte, 31))} {
		if _, err := New("", nil, nil, bad, ""); err == nil {
			t.Errorf("%q was accepted", bad)
		} else if bad != "" && strings.Contains(err.Error(), bad+" ") {
			t.Errorf("the key is in the message: %v", err)
		}
	}
}

func TestWhatAnAlertSays(t *testing.T) {
	m := cricket.DemoMatch()
	state, seen := cricket.NewLoop(m, 1, 0), map[string]bool{}
	rng := random.New(random.NewPCG(42, 0)).Float64
	for state.Loop < 12 {
		ball, after, err := cricket.Simulate(m, state, rng, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		state = after
		if ball.Wicket == nil {
			continue
		}
		a := wicket(m, &ball, after)
		text := a.Title + " | " + a.Body
		for _, line := range after.Current().Batters {
			if line.Name == ball.Wicket.Player && a.Title != fmt.Sprintf("Wicket! %s is out for %d", line.Name, line.Runs) {
				t.Errorf("title: %q", a.Title)
			}
		}
		if !strings.Contains(text, ball.Wicket.Player+" was ") || strings.ContainsAny(text, "%<>{}") ||
			!strings.Contains(a.Body, "/") || strings.HasSuffix(a.Body, "..") {
			t.Errorf("%q", text)
		}
		if after.Result != "" {
			if !strings.HasSuffix(a.Body, string(after.Result)+".") {
				t.Errorf("no result: %q", text)
			}
			seen["result"] = true
		}
		seen[ball.Wicket.Kind] = true
	}
	for _, kind := range []string{cricket.Caught, cricket.Bowled, cricket.LBW, cricket.RunOut, cricket.Stumped} {
		if !seen[kind] {
			t.Errorf("never saw %s", kind)
		}
	}
}

// The lock screen gets one message for every over and every wicket, and never two for a ball.
func TestTheScoreAfterEveryOver(t *testing.T) {
	a := newAlerts(t)
	m := a.match()
	state, seen := cricket.NewLoop(m, 1, 0), map[string]bool{}
	rng := random.New(random.NewPCG(7, 0)).Float64
	for state.Loop < 12 {
		ball, after, err := cricket.Simulate(m, state, rng, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		state = after
		a.Bowled(&ball, after)
		inn := after.Current()
		lastOfOver := ball.Legal && ball.Ball == 6 || inn.Done
		if sent := len(a.queue) == 1; sent != (ball.Wicket != nil || lastOfOver) {
			t.Fatalf("seq %d: sent %v, wicket %v, last of the over %v", ball.Seq, sent, ball.Wicket != nil, lastOfOver)
		} else if !sent {
			continue
		}
		got := <-a.queue
		if got.Seq != ball.Seq || got.Quiet != (ball.Wicket == nil) {
			t.Fatalf("seq %d: %+v", ball.Seq, got)
		}
		if !got.Quiet {
			continue
		}
		if want := fmt.Sprintf("%s %d/%d (%s)", m.Team(inn.Batting).Short, inn.Runs, inn.Wickets, cricket.OversText(inn.Balls)); got.Title != want {
			t.Errorf("title %q, want %q", got.Title, want)
		}
		if strings.ContainsAny(got.Body, "%<>{}") || !strings.HasSuffix(got.Body, strings.Join(inn.Over.Balls, " ")) || len(got.Body) > 160 {
			t.Errorf("%q", got.Body)
		}
		first, _, _ := strings.Cut(got.Body, "\n")
		switch {
		case after.Result != "":
			seen["result"] = first == string(after.Result)
		case inn.Target != nil:
			seen["chase"] = first == fmt.Sprintf("Need %d from %s", *inn.Target-inn.Runs, cricket.Plural(m.Overs*6-inn.Balls, "ball"))
		case inn.Done:
			seen["break"] = strings.HasSuffix(first, fmt.Sprintf(" need %d to win", inn.Runs+1))
		default:
			seen["first innings"] = strings.HasPrefix(first, "Run rate ")
			for _, line := range inn.Batters {
				if there := strings.Contains(got.Body, line.Name+" "); there != (line.Out == nil) {
					t.Errorf("%s, out %v: %q", line.Name, line.Out != nil, got.Body)
				}
			}
		}
	}
	for _, moment := range []string{"first innings", "break", "chase", "result"} {
		if !seen[moment] {
			t.Errorf("%s: never seen, or wrong", moment)
		}
	}
}

// Whatever happens to the alerts, whoever bowls must be able to go on.
func TestTheBowlerNeverWaits(t *testing.T) {
	a, m := newAlerts(t), cricket.DemoMatch()
	state, wickets := cricket.NewLoop(m, 1, 0), 0
	rng := random.New(random.NewPCG(1, 0)).Float64
	for wickets < 40 { // nobody is sending them: Run was never called
		ball, after, err := cricket.Simulate(m, state, rng, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		if state = after; ball.Wicket != nil {
			wickets++
		}
		a.Bowled(&ball, after)
	}
	if len(a.queue) != cap(a.queue) {
		t.Errorf("%d alerts are waiting", len(a.queue))
	}
}
