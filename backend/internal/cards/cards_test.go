package cards

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	random "math/rand/v2"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// play goes through some matches ball by ball.
func play(t *testing.T, seed uint64, loops int, each func(f *store.Fixture, b *cricket.Ball, s *cricket.State)) {
	t.Helper()
	f := &store.Fixture{Match: *cricket.DemoMatch(), Phase: store.Live, Shown: true, Repeats: true}
	state := cricket.NewLoop(&f.Match, 1, 0)
	rng := random.New(random.NewPCG(seed, 0)).Float64
	for state.Loop <= loops {
		ball, after, err := cricket.Simulate(&f.Match, state, rng, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		if after.Loop > loops {
			return
		}
		state = after
		each(f, &ball, after)
	}
}

func TestTheCardAfterEveryBall(t *testing.T) {
	seen, longest := map[string]bool{}, 0
	play(t, 3, 12, func(f *store.Fixture, b *cricket.Ball, s *cricket.State) {
		c, inn := Of(f, s), s.Current()
		team := f.Match.Team(inn.Batting)
		if c.Score != fmt.Sprintf("%d/%d", b.Score.Runs, b.Score.Wickets) || c.Team != team.Short || c.Title != team.Name ||
			!strings.HasPrefix(c.Teams, team.Short+" v ") || c.Done != inn.Balls || c.All != f.Overs*6 || c.Starts != nil || !c.Live {
			t.Fatalf("seq %d: %+v", b.Seq, c)
		}
		if len(c.Fallen) != inn.Wickets || !slices.IsSorted(c.Fallen) || len(c.Fallen) > 0 && c.Fallen[len(c.Fallen)-1] > c.Done {
			t.Fatalf("seq %d: wickets fell at %v of %d balls", b.Seq, c.Fallen, c.Done)
		}
		if b.Wicket != nil && c.Fallen[len(c.Fallen)-1] != inn.Balls {
			t.Errorf("seq %d: the last wicket is at %v, not at %d", b.Seq, c.Fallen, inn.Balls)
		}
		if c.Over != (s.Result != "") {
			t.Fatalf("seq %d: over %v, result %q", b.Seq, c.Over, s.Result)
		}
		overs := b.Score.Overs + " overs. "
		switch {
		case s.Result != "":
			seen["result"] = c.Words == string(s.Result) && len(c.Balls) == 0
		case inn.Target != nil:
			seen["chase"] = strings.HasPrefix(c.Words, overs+"Need ")
		case inn.Done:
			seen["break"] = strings.HasPrefix(c.Words, overs) && strings.HasSuffix(c.Words, " to win")
		default:
			seen["first innings"] = strings.HasPrefix(c.Words, overs+"Run rate ")
		}
		data, err := json.Marshal(c)
		if err != nil || strings.Contains(string(data), `"balls":null`) || strings.Contains(string(data), `"fallen":null`) {
			t.Fatalf("%s: %v", data, err) // Swift wants a list there
		}
		longest = max(longest, len(data))
	})
	for _, moment := range []string{"first innings", "break", "chase", "result"} {
		if !seen[moment] {
			t.Errorf("%s: never seen, or wrong", moment)
		}
	}
	// Apple takes 4096 bytes, together with what the app gave the card at the start.
	if longest < 100 || longest > 1000 {
		t.Errorf("the longest card has %d bytes", longest)
	}
}

func TestTheCardInEveryPhase(t *testing.T) {
	at := time.Unix(1_800_000_000, 0)
	state := cricket.NewLoop(cricket.DemoMatch(), 1, 0)
	for name, c := range map[string]struct {
		change func(f *store.Fixture)
		check  func(c Card) bool
	}{
		"playing": {func(f *store.Fixture) {}, func(c Card) bool { return c.Live && !c.Over && c.Score == "0/0" }},
		"upcoming": {func(f *store.Fixture) { f.Phase = store.Upcoming }, func(c Card) bool {
			return c.Words == "Starts soon" && c.Starts == nil && c.Score == "" && !c.Live && !c.Over
		}},
		"with time":  {func(f *store.Fixture) { f.Phase, f.StartsAt = store.Upcoming, &at }, func(c Card) bool { return *c.Starts == at.Unix() && c.Words == "" }},
		"with note":  {func(f *store.Fixture) { f.Phase, f.Note = store.Upcoming, "Gates open at six" }, func(c Card) bool { return c.Words == "Gates open at six" }},
		"paused":     {func(f *store.Fixture) { f.Phase = store.Paused }, func(c Card) bool { return c.Words == "Play is paused" && !c.Live && !c.Over && c.Score == "0/0" }},
		"rain":       {func(f *store.Fixture) { f.Phase, f.Note = store.Paused, "Rain" }, func(c Card) bool { return c.Words == "Rain" }},
		"broken off": {func(f *store.Fixture) { f.Phase = store.Finished }, func(c Card) bool { return c.Over && !c.Live && strings.Contains(c.Words, "ended early") }},
		"hidden":     {func(f *store.Fixture) { f.Shown = false }, func(c Card) bool { return c.Over && !c.Live }},
	} {
		f := &store.Fixture{Match: *cricket.DemoMatch(), Phase: store.Live, Shown: true}
		c.change(f)
		if got := Of(f, state); !c.check(got) || got.Title == "" || got.Teams == "" {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

// Wickets, fours, sixes and whatever changes the match arrive at once. The rest may wait a bit.
func TestWhatIsBig(t *testing.T) {
	var before *Card
	loud, all := 0, 0
	play(t, 5, 3, func(f *store.Fixture, b *cricket.Ball, s *cricket.State) {
		c := Of(f, s)
		if before != nil {
			want := b.Wicket != nil || b.Extra == "" && (b.RunsBat == 4 || b.RunsBat == 6) || s.Result != "" || c.Title != before.Title
			if got := big(*before, c); got != want && b.Extra == "" {
				t.Errorf("seq %d (%v): big %v", b.Seq, c.Balls, got)
			}
			if all++; big(*before, c) {
				loud++
			}
		}
		before = &c
	})
	if loud == 0 || loud > all/2 {
		t.Errorf("%d of %d balls are big", loud, all)
	}
	calm := Card{Title: "A", Live: true, Balls: []string{"4"}, Done: 1}
	if note := calm; big(calm, note) {
		t.Error("nothing has changed")
	}
	if paused := (Card{Title: "A", Balls: []string{"4"}, Done: 1}); !big(calm, paused) {
		t.Error("a pause is not big")
	}
}

func pushKey(t *testing.T) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

func TestOurKey(t *testing.T) {
	good := pushKey(t)
	if _, err := NewApple(good, "ABCDEFGHIJ", "KLMNOPQRST", ""); err != nil {
		t.Error(err)
	}
	// base64 on a Linux server breaks the lines.
	if _, err := NewApple(good[:76]+"\n"+good[76:]+"\n", "ABCDEFGHIJ", "KLMNOPQRST", ""); err != nil {
		t.Error("broken lines:", err)
	}
	file, _ := base64.StdEncoding.DecodeString(good)
	for name, c := range map[string][3]string{
		"the file itself": {string(file), "ABCDEFGHIJ", "KLMNOPQRST"},
		"half a key":      {good[:80], "ABCDEFGHIJ", "KLMNOPQRST"},
		"no key":          {base64.StdEncoding.EncodeToString([]byte("hello")), "ABCDEFGHIJ", "KLMNOPQRST"},
		"no key id":       {good, "", "KLMNOPQRST"},
		"no team":         {good, "ABCDEFGHIJ", ""},
	} {
		_, err := NewApple(c[0], c[1], c[2], "")
		if err == nil {
			t.Errorf("%s was accepted", name)
		} else if strings.Contains(err.Error(), c[0][:8]) {
			t.Errorf("%s: the key is in the message: %v", name, err)
		}
	}
}

// An iPhone silently drops a message in which a name is missing or has another type, so the app
// and the server must have the same ones.
func TestTheAppKnowsTheSameNames(t *testing.T) {
	const file = "../../../app/modules/livescore/ios/ScoreAttributes.swift"
	code, err := os.ReadFile(file)
	if os.IsNotExist(err) {
		t.Skip("the app is not here")
	} else if err != nil {
		t.Fatal(err)
	}
	_, state, found := strings.Cut(string(code), "struct ContentState")
	if !found {
		t.Fatal("no ContentState in", file)
	}
	state, _, _ = strings.Cut(state, "\n  }")
	app := map[string]string{}
	for _, line := range regexp.MustCompile(`(?m)^\s*var (\w+): (\S+)`).FindAllStringSubmatch(state, -1) {
		app[line[1]] = line[2]
	}
	server := map[string]string{}
	kinds := map[string]string{"string": "String", "int": "Int", "bool": "Bool", "[]string": "[String]", "[]int": "[Int]", "*int64": "Int?"}
	for card, i := reflect.TypeFor[Card](), 0; i < card.NumField(); i++ {
		server[card.Field(i).Tag.Get("json")] = kinds[card.Field(i).Type.String()]
	}
	if !reflect.DeepEqual(app, server) {
		t.Errorf("the app has %v, the server %v", app, server)
	}
}
