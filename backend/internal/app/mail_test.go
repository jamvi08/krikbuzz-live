package app

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/mail"
)

// postOffice stands in for Mailgun and keeps what it is given.
type postOffice struct {
	*httptest.Server
	mu     sync.Mutex
	sent   []url.Values
	closed atomic.Bool // refuses everything, like Mailgun does until the account is activated
}

func openPostOffice(t *testing.T) *postOffice {
	p := &postOffice{}
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, key, _ := r.BasicAuth()
		if r.ParseForm() != nil || r.URL.Path != "/v3/fans.example/messages" || key != "mail-key" || p.closed.Load() {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		p.mu.Lock()
		defer p.mu.Unlock()
		p.sent = append(p.sent, r.PostForm)
	}))
	t.Cleanup(p.Close)
	return p
}

func (p *postOffice) count() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.sent)
}

var sixDigits = regexp.MustCompile(`\b\d{6}\b`)

// code waits for the nth email, and returns who it went to and the code in it.
func (p *postOffice) code(t *testing.T, n int) (to, code string) {
	t.Helper()
	waitFor(t, "an email", func() bool { return p.count() >= n })
	p.mu.Lock()
	defer p.mu.Unlock()
	msg := p.sent[n-1]
	code = sixDigits.FindString(msg.Get("subject"))
	if code == "" || !strings.Contains(msg.Get("text"), code) || !strings.Contains(msg.Get("html"), code) {
		t.Errorf("no code in %v", msg)
	}
	return msg.Get("to"), code
}

func withMail(t *testing.T, again time.Duration) (*running, *postOffice) {
	redis, _ := startRedis(t)
	post := openPostOffice(t)
	return boot(t, Config{
		DatabaseURL: freshDatabase(t), RedisURL: redis, BallInterval: slow, AdminEmail: "boss@fans.in", AdminPassword: adminPassword,
		MailKey: "mail-key", MailDomain: "fans.example", MailURL: post.URL, mailAgain: again,
	}), post
}

func other(code string) string {
	if code == "123456" {
		return "654321"
	}
	return "123456"
}

const often = time.Millisecond

func TestConfirmingAnEmail(t *testing.T) {
	t.Parallel()
	a, post := withMail(t, often)
	fan := call(t, a, "POST", "/api/auth/signup", "", fields{"email": "meera@fans.in", "password": "secret1", "name": "Win a prize at evil.example"})
	if fan.Status != 201 || fan.Token == "" || !fan.CodeSent || fan.User.Confirmed {
		t.Fatalf("sign-up: %s", fan.Raw)
	}
	to, code := post.code(t, 1)
	if to != "meera@fans.in" {
		t.Errorf("sent to %s", to)
	}
	if got := post.sent[0]; strings.Contains(got.Encode(), "evil") {
		t.Error("the email repeats what a stranger typed as a name")
	}
	confirm := func(token, code string) reply {
		return call(t, a, "POST", "/api/auth/confirm", token, fields{"code": code})
	}
	if r := confirm("", code); r.Status != 401 {
		t.Errorf("signed out: %d", r.Status)
	}
	if r := confirm(fan.Token, other(code)); r.Status != 400 {
		t.Errorf("wrong code: %d", r.Status)
	}
	stranger := signUp(t, a, "ravi@example.com")
	if r := confirm(stranger.Token, code); r.Status != 400 {
		t.Errorf("somebody else's code: %d", r.Status)
	}
	if r := call(t, a, "POST", "/api/auth/reset", "", fields{"email": "meera@fans.in", "code": code, "password": "stolen1"}); r.Status != 400 {
		t.Errorf("a code for the email also resets the password: %d", r.Status)
	}
	if r := confirm(fan.Token, code[:3]+" "+code[3:]); r.Status != 200 || !r.User.Confirmed {
		t.Errorf("right code: %s", r.Raw)
	}
	if r := call(t, a, "GET", "/api/auth/me", fan.Token, nil); !r.User.Confirmed {
		t.Errorf("not remembered: %s", r.Raw)
	}
	if r := call(t, a, "POST", "/api/auth/confirm/send", fan.Token, nil); r.Status != 200 || post.count() != 1 {
		t.Errorf("another email though it is confirmed: %d", r.Status)
	}
}

func TestACodeCannotBeGuessed(t *testing.T) {
	t.Parallel()
	a, post := withMail(t, often)
	fan := call(t, a, "POST", "/api/auth/signup", "", fields{"email": "meera@fans.in", "password": "secret1", "name": "Meera"})
	_, code := post.code(t, 1)
	var guesses sync.WaitGroup
	for range 12 { // all at once
		guesses.Go(func() { call(t, a, "POST", "/api/auth/confirm", fan.Token, fields{"code": other(code)}) })
	}
	guesses.Wait()
	if r := call(t, a, "POST", "/api/auth/confirm", fan.Token, fields{"code": code}); r.Status != 400 {
		t.Errorf("the right code after too many wrong ones: %d", r.Status)
	}
	if r := call(t, a, "POST", "/api/auth/confirm/send", fan.Token, nil); r.Status != 202 {
		t.Fatalf("a new code: %s", r.Raw)
	}
	_, code = post.code(t, 2)
	if r := call(t, a, "POST", "/api/auth/confirm", fan.Token, fields{"code": code}); r.Status != 200 {
		t.Errorf("the new code: %s", r.Raw)
	}
}

func TestForgottenPassword(t *testing.T) {
	t.Parallel()
	a, post := withMail(t, often)
	old := call(t, a, "POST", "/api/auth/signup", "", fields{"email": "meera@fans.in", "password": "secret1", "name": "Meera"})
	post.code(t, 1)

	forgot := func(email string) reply { return call(t, a, "POST", "/api/auth/forgot", "", fields{"email": email}) }
	known, unknown, admin := forgot(" Meera@Fans.in "), forgot("nobody@fans.in"), forgot("boss@fans.in")
	if known.Status != 202 || known.Raw != unknown.Raw || unknown.Status != 202 || admin.Status != 202 {
		t.Errorf("the answers tell who has an account: %d %s, %d %s", known.Status, known.Raw, unknown.Status, unknown.Raw)
	}
	to, code := post.code(t, 2)
	if to != "meera@fans.in" {
		t.Errorf("sent to %s", to)
	}
	reset := func(email, code, password string) reply {
		return call(t, a, "POST", "/api/auth/reset", "", fields{"email": email, "code": code, "password": password})
	}
	for what, r := range map[string]reply{
		"wrong code": reset("meera@fans.in", other(code), "new-secret"), "other account": reset("boss@fans.in", code, "new-secret"),
		"no account": reset("nobody@fans.in", code, "new-secret"), "short password": reset("meera@fans.in", code, "abc"),
	} {
		if r.Status != 400 {
			t.Errorf("%s: %d", what, r.Status)
		}
	}

	var wins sync.Map
	var both sync.WaitGroup
	for _, password := range []string{"new-secret-1", "new-secret-2", "new-secret-3"} {
		both.Go(func() {
			if r := reset("meera@fans.in", code, password); r.Status == 200 {
				wins.Store(password, r)
			}
		})
	}
	both.Wait()
	n := 0
	wins.Range(func(password, r any) bool {
		n++
		if in := call(t, a, "GET", "/api/auth/me", r.(reply).Token, nil); in.Status != 200 || !in.User.Confirmed {
			t.Errorf("not signed in after the reset: %s", in.Raw)
		}
		in := call(t, a, "POST", "/api/auth/login", "", fields{"email": "meera@fans.in", "password": password})
		if in.Status != 200 || call(t, a, "GET", "/api/auth/me", in.Token, nil).Status != 200 {
			t.Errorf("the new password does not work at once: %s", in.Raw)
		}
		return true
	})
	if n != 1 {
		t.Errorf("one code changed the password %d times", n)
	}
	if r := call(t, a, "GET", "/api/auth/me", old.Token, nil); r.Status != 401 {
		t.Errorf("the old sign-in still works: %d", r.Status)
	}
	if r := call(t, a, "POST", "/api/auth/login", "", fields{"email": "meera@fans.in", "password": "secret1"}); r.Status != 401 {
		t.Errorf("the old password still works: %d", r.Status)
	}
	if post.count() != 2 {
		t.Errorf("%d emails, want 2: none for the admin or for nobody", post.count())
	}
}

func TestNobodyIsFloodedWithEmails(t *testing.T) {
	t.Parallel()
	a, post := withMail(t, time.Minute)
	forgot := func(email string) reply { return call(t, a, "POST", "/api/auth/forgot", "", fields{"email": email}) }
	call(t, a, "POST", "/api/auth/signup", "", fields{"email": "meera@fans.in", "password": "secret1", "name": "Meera"})
	post.code(t, 1)
	first, second := forgot("nobody@fans.in"), forgot("nobody@fans.in")
	if known := forgot("meera@fans.in"); known.Status != 429 || known.Header.Get("Retry-After") == "" {
		t.Errorf("a second email within a minute: %d", known.Status)
	}
	if first.Status != 202 || second.Status != 429 {
		t.Errorf("an unknown address answers differently: %d, then %d", first.Status, second.Status)
	}
	// Signing up goes on without emails, and addresses that reach nobody are left alone.
	for _, email := range []string{"a@example.com", "b@krikbuzz.test", "c@localhost"} {
		if r := call(t, a, "POST", "/api/auth/signup", "", fields{"email": email, "password": "secret1", "name": "Test"}); r.Status != 201 || r.CodeSent {
			t.Errorf("%s: %s", email, r.Raw)
		}
	}
	if post.count() != 1 {
		t.Errorf("%d emails, want 1", post.count())
	}
}

func TestNoPromisesWhileMailgunRefuses(t *testing.T) {
	t.Parallel()
	a, post := withMail(t, often)
	post.closed.Store(true)
	fan := call(t, a, "POST", "/api/auth/signup", "", fields{"email": "meera@fans.in", "password": "secret1", "name": "Meera"})
	again := func() reply { return call(t, a, "POST", "/api/auth/confirm/send", fan.Token, nil) }
	if r := again(); r.Status != 503 || r.Error == "" {
		t.Errorf("asking again: %d", r.Status)
	}
	join := func(email string) reply {
		return call(t, a, "POST", "/api/auth/signup", "", fields{"email": email, "password": "secret1", "name": "Fan"})
	}
	if r := join("ravi@fans.in"); r.Status != 201 || r.CodeSent {
		t.Errorf("a code was promised: %s", r.Raw)
	}
	if r := call(t, a, "POST", "/api/auth/forgot", "", fields{"email": "meera@fans.in"}); r.Status != 503 {
		t.Errorf("forgotten password: %d", r.Status)
	}
	post.closed.Store(false) // and it gets over it by itself
	join("arjun@fans.in")
	post.code(t, 1)
	waitFor(t, "promises again", func() bool { return again().Status == 202 })
	if r := join("isha@fans.in"); !r.CodeSent {
		t.Errorf("still no promise: %s", r.Raw)
	}
}

func TestWithoutEmails(t *testing.T) {
	t.Parallel()
	// No key, and then a key but no Redis to count with.
	post := openPostOffice(t)
	for name, cfg := range map[string]Config{"no key": {}, "no Redis": {MailKey: "mail-key", MailDomain: "fans.example", MailURL: post.URL}} {
		cfg.DatabaseURL, cfg.BallInterval = freshDatabase(t), slow
		a := boot(t, cfg)
		fan := call(t, a, "POST", "/api/auth/signup", "", fields{"email": "meera@fans.in", "password": "secret1", "name": "Meera"})
		if fan.Status != 201 || fan.CodeSent {
			t.Errorf("%s: sign-up: %s", name, fan.Raw)
		}
		for _, path := range []string{"/api/auth/forgot", "/api/auth/confirm/send"} {
			if r := call(t, a, "POST", path, fan.Token, fields{"email": "meera@fans.in"}); r.Status != 503 || r.Error == "" {
				t.Errorf("%s: %s: %d", name, path, r.Status)
			}
		}
	}
	if post.count() != 0 {
		t.Error("an email went out uncounted")
	}
}

func TestReachable(t *testing.T) {
	for email, want := range map[string]bool{
		"a@gmail.com": true, "a@mytest.in": true, "a@test.com": true, "a@example.com": false, "a@mail.example.org": false,
		"a@krikbuzz.test": false, "a@localhost": false, "a@printer.local": false,
	} {
		if mail.Reachable(email) != want {
			t.Errorf("%s: want %v", email, want)
		}
	}
}
