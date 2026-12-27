package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const (
	testSecret    = "a secret that is only used in tests"
	adminEmail    = "admin@example.com"
	adminPassword = "admin-password-for-tests"
)

type reply struct {
	Status int
	Raw    string
	Token  string
	Error  string
	User   struct {
		ID, Email, Name, Role string
		Confirmed             bool
	}
	CodeSent bool
	Ball     cricket.Ball
	Message  store.ChatMessage
	Answer   string
	Refused  bool
	Header   http.Header `json:"-"`
}

func call(t *testing.T, a *running, method, path, token string, body any) reply {
	t.Helper()
	var data []byte
	switch b := body.(type) {
	case nil:
	case string:
		data = []byte(b)
	default:
		data, _ = json.Marshal(b)
	}
	req, err := http.NewRequest(method, "http://"+a.Addr+path, bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	r := reply{Status: res.StatusCode, Raw: string(raw), Header: res.Header}
	if err := json.Unmarshal(raw, &r); err != nil {
		t.Fatalf("%s %s answered %q", method, path, raw)
	}
	return r
}

type fields map[string]any

func signUp(t *testing.T, a *running, email string) reply {
	t.Helper()
	r := call(t, a, "POST", "/api/auth/signup", "", fields{"email": email, "password": "secret1", "name": "Meera"})
	if r.Status != 201 || r.Token == "" {
		t.Fatalf("signup: %d %s", r.Status, r.Raw)
	}
	return r
}

func login(t *testing.T, a *running, email, password string) reply {
	t.Helper()
	return call(t, a, "POST", "/api/auth/login", "", fields{"email": email, "password": password})
}

func TestSignUpAndLogin(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	a := boot(t, Config{DatabaseURL: db})

	made := signUp(t, a, "  Meera@Example.com ")
	if u := made.User; u.Email != "meera@example.com" || u.Name != "Meera" || u.Role != "fan" || u.ID == "" {
		t.Errorf("signup gave %+v", u)
	}
	in := login(t, a, "MEERA@example.com", "secret1")
	if in.Status != 200 || in.Token == "" || in.User != made.User {
		t.Errorf("login: %d %s", in.Status, in.Raw)
	}
	for _, token := range []string{made.Token, in.Token} {
		if me := call(t, a, "GET", "/api/auth/me", token, nil); me.Status != 200 || me.User != made.User {
			t.Errorf("me: %d %s", me.Status, me.Raw)
		}
	}
	for _, r := range []reply{made, in} {
		if strings.Contains(strings.ToLower(r.Raw), "hash") || strings.Contains(r.Raw, "secret1") || strings.Contains(r.Raw, "$2a$") {
			t.Errorf("a reply gives away something about the password: %s", r.Raw)
		}
	}

	conn, err := pgx.Connect(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(context.Background())
	var stored string
	if err := conn.QueryRow(context.Background(), `select password_hash from users`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(stored, "$2") {
		t.Errorf("the password is stored as %q, which is not a bcrypt hash", stored)
	}

	// The same answer for a wrong password and an unknown email, so neither gives anything away.
	wrong, unknown := login(t, a, "meera@example.com", "secret2"), login(t, a, "nobody@example.com", "secret1")
	if wrong.Status != 401 || unknown.Status != 401 || wrong.Raw != unknown.Raw {
		t.Errorf("wrong password: %d %s; unknown email: %d %s", wrong.Status, wrong.Raw, unknown.Status, unknown.Raw)
	}
}

func TestSignUpRejectsBadInput(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t)})
	signUp(t, a, "taken@example.com")
	good := func(change fields) fields {
		f := fields{"email": "new@example.com", "password": "secret1", "name": "Arjun"}
		for k, v := range change {
			f[k] = v
		}
		return f
	}
	for what, test := range map[string]struct {
		body any
		want int
	}{
		"email in use, other case": {good(fields{"email": "TAKEN@example.com"}), 409},
		"no email":                 {good(fields{"email": ""}), 400},
		"not an email":             {good(fields{"email": "arjun"}), 400},
		"email with a name":        {good(fields{"email": "Arjun <new@example.com>"}), 400},
		"short password":           {good(fields{"password": "12345"}), 400},
		"password over 72 bytes":   {good(fields{"password": strings.Repeat("x", 73)}), 400},
		"no name":                  {good(fields{"name": "  "}), 400},
		"long name":                {good(fields{"name": strings.Repeat("x", 41)}), 400},
		"name with a null byte":    {good(fields{"name": "a\x00b"}), 400},
		"number as email":          {good(fields{"email": 5}), 400},
		"not JSON":                 {"email=new@example.com", 400},
		"nothing":                  {"", 400},
		"huge":                     {good(fields{"name": strings.Repeat("x", 20<<10)}), 400},
	} {
		if r := call(t, a, "POST", "/api/auth/signup", "", test.body); r.Status != test.want || r.Error == "" {
			t.Errorf("%s: %d %s, want %d", what, r.Status, r.Raw, test.want)
		}
	}
}

func TestOneAccountPerEmailEvenAtOnce(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t)})
	var mu sync.Mutex
	got := map[int]int{}
	var all sync.WaitGroup
	for range 20 {
		all.Go(func() {
			r := call(t, a, "POST", "/api/auth/signup", "", fields{"email": "same@example.com", "password": "secret1", "name": "Zoya"})
			mu.Lock()
			got[r.Status]++
			mu.Unlock()
		})
	}
	all.Wait()
	if got[201] != 1 || got[409] != 19 {
		t.Errorf("20 signups at once gave %v", got)
	}
}

func TestRolesAreEnforcedOnTheServer(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{
		DatabaseURL: freshDatabase(t), BallInterval: time.Hour,
		AdminEmail: adminEmail, AdminPassword: adminPassword,
	})
	a.reaches(t, 1)
	const simulate = "/api/matches/demo/simulate"

	sneaky := call(t, a, "POST", "/api/auth/signup", "", fields{
		"email": "sneaky@example.com", "password": "secret1", "name": "Sneaky", "role": "admin", "Role": "admin",
		"user": fields{"role": "admin"},
	})
	if sneaky.Status != 201 || sneaky.User.Role != "fan" {
		t.Fatalf("signing up with role admin gave %d %s", sneaky.Status, sneaky.Raw)
	}
	if r := call(t, a, "POST", simulate, "", nil); r.Status != 401 {
		t.Errorf("logged out: %d %s", r.Status, r.Raw)
	}
	if r := call(t, a, "POST", simulate, sneaky.Token, fields{"role": "admin"}); r.Status != 403 {
		t.Errorf("fan: %d %s", r.Status, r.Raw)
	}
	if seq := a.state().Seq; seq != 1 {
		t.Errorf("a refused request still bowled: seq is %d", seq)
	}

	admin := login(t, a, adminEmail, adminPassword)
	if admin.Status != 200 || admin.User.Role != "admin" {
		t.Fatalf("admin login: %d %s", admin.Status, admin.Raw)
	}
	fan := joinAt(t, a, 1)
	for want := 2; want <= 4; want++ {
		if r := call(t, a, "POST", simulate, admin.Token, nil); r.Status != 200 || r.Ball.Seq != want {
			t.Errorf("admin: %d %s, want ball %d", r.Status, r.Raw, want)
		}
	}
	fan.has(t, 3)
	inOrder(t, "fan", fan.got(), 1)
	if r := call(t, a, "POST", "/api/matches/nope/simulate", admin.Token, nil); r.Status != 404 {
		t.Errorf("unknown match: %d %s", r.Status, r.Raw)
	}
}

func TestForgedAndExpiredTokens(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t), AdminEmail: adminEmail, AdminPassword: adminPassword})
	id := login(t, a, adminEmail, adminPassword).User.ID
	now := time.Now()
	claims := func(change func(*jwt.RegisteredClaims)) jwt.RegisteredClaims {
		c := jwt.RegisteredClaims{Issuer: "krikbuzz", Subject: id, IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour))}
		if change != nil {
			change(&c)
		}
		return c
	}
	sign := func(method jwt.SigningMethod, key any, c jwt.RegisteredClaims) string {
		token, err := jwt.NewWithClaims(method, c).SignedString(key)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	secret := []byte(testSecret)
	valid := sign(jwt.SigningMethodHS256, secret, claims(nil))
	if r := call(t, a, "GET", "/api/auth/me", valid, nil); r.Status != 200 {
		t.Fatalf("a correct token was refused, so the rest proves nothing: %d %s", r.Status, r.Raw)
	}
	for what, token := range map[string]string{
		"empty":          "",
		"nonsense":       "abc.def.ghi",
		"other secret":   sign(jwt.SigningMethodHS256, []byte("someone else's secret, also quite long"), claims(nil)),
		"unsigned":       sign(jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, claims(nil)),
		"other method":   sign(jwt.SigningMethodHS512, secret, claims(nil)),
		"expired":        sign(jwt.SigningMethodHS256, secret, claims(func(c *jwt.RegisteredClaims) { c.ExpiresAt = jwt.NewNumericDate(now.Add(-time.Minute)) })),
		"never expires":  sign(jwt.SigningMethodHS256, secret, claims(func(c *jwt.RegisteredClaims) { c.ExpiresAt = nil })),
		"other issuer":   sign(jwt.SigningMethodHS256, secret, claims(func(c *jwt.RegisteredClaims) { c.Issuer = "elsewhere" })),
		"no such user":   sign(jwt.SigningMethodHS256, secret, claims(func(c *jwt.RegisteredClaims) { c.Subject = "00000000-0000-0000-0000-000000000000" })),
		"id is not uuid": sign(jwt.SigningMethodHS256, secret, claims(func(c *jwt.RegisteredClaims) { c.Subject = "1 or 1=1" })),
		"too old":        sign(jwt.SigningMethodHS256, secret, claims(func(c *jwt.RegisteredClaims) { c.IssuedAt = jwt.NewNumericDate(now.Add(-time.Hour)) })),
		"signature cut":  valid[:strings.LastIndex(valid, ".")+1],
	} {
		if r := call(t, a, "GET", "/api/auth/me", token, nil); r.Status != 401 {
			t.Errorf("%s: %d %s", what, r.Status, r.Raw)
		}
	}
}

func TestAdminComesFromTheSettings(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	one := boot(t, Config{DatabaseURL: db, AdminEmail: adminEmail, AdminPassword: adminPassword})
	before := login(t, one, adminEmail, adminPassword)

	// Same settings, second server: nothing changes and the admin stays signed in.
	same := boot(t, Config{DatabaseURL: db, AdminEmail: adminEmail, AdminPassword: adminPassword})
	if r := call(t, same, "GET", "/api/auth/me", before.Token, nil); r.Status != 200 {
		t.Errorf("a restart signed the admin out: %d", r.Status)
	}

	// A new password ends old sessions. Tokens count in whole seconds, so let one pass.
	time.Sleep(1100 * time.Millisecond)
	changed := boot(t, Config{DatabaseURL: db, AdminEmail: adminEmail, AdminPassword: "a-completely-new-password"})
	if r := call(t, changed, "GET", "/api/auth/me", before.Token, nil); r.Status != 401 {
		t.Errorf("the old token still works after a new password: %d", r.Status)
	}
	if r := login(t, changed, adminEmail, adminPassword); r.Status != 401 {
		t.Errorf("the old password still works: %d", r.Status)
	}
	if r := login(t, changed, adminEmail, "a-completely-new-password"); r.Status != 200 || r.User.Role != "admin" || r.User.ID != before.User.ID {
		t.Errorf("new password: %d %s", r.Status, r.Raw)
	}
}

func TestUnsafeSettingsStopTheServer(t *testing.T) {
	t.Parallel()
	db := freshDatabase(t)
	for what, cfg := range map[string]Config{
		"no secret":            {},
		"short secret":         {JWTSecret: "short"},
		"short admin password": {JWTSecret: testSecret, AdminEmail: adminEmail, AdminPassword: "admin"},
		"admin without email":  {JWTSecret: testSecret, AdminPassword: adminPassword},
	} {
		cfg.Addr, cfg.DatabaseURL, cfg.RedisURL, cfg.BallInterval = "127.0.0.1:0", db, noRedis, time.Hour
		if a, err := Start(context.Background(), cfg); err == nil {
			a.Close()
			t.Errorf("%s: the server started", what)
		}
	}
}

func TestPasswordGuessing(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	a := boot(t, Config{DatabaseURL: freshDatabase(t), RedisURL: redis})
	signUp(t, a, "target@example.com")
	signUp(t, a, "other@example.com")

	// Getting it right in between starts the count again.
	for range 9 {
		login(t, a, "target@example.com", "wrong-guess")
	}
	if r := login(t, a, "target@example.com", "secret1"); r.Status != 200 {
		t.Fatalf("the right password after 9 wrong ones: %d %s", r.Status, r.Raw)
	}

	var mu sync.Mutex
	got := map[int]int{}
	var all sync.WaitGroup
	for i := range 60 {
		all.Go(func() {
			r := login(t, a, "target@example.com", fmt.Sprint("guess-", i))
			mu.Lock()
			got[r.Status]++
			mu.Unlock()
		})
	}
	all.Wait()
	// The few that were already being checked when the limit was reached still count.
	if got[401] < 10 || got[401] > 10+runtime.NumCPU() || got[429] == 0 || got[401]+got[429] != 60 {
		t.Errorf("60 guesses at once gave %v", got)
	}
	t.Logf("60 guesses at once: %v", got)
	if r := login(t, a, "target@example.com", "secret1"); r.Status != 429 {
		t.Errorf("after too many guesses even the right password should wait: %d", r.Status)
	}
	if r := login(t, a, "other@example.com", "secret1"); r.Status != 200 {
		t.Errorf("another account is blocked too: %d", r.Status)
	}
}

func TestLoginWorksWithoutRedis(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t)}) // noRedis
	signUp(t, a, "meera@example.com")
	if r := login(t, a, "meera@example.com", "secret1"); r.Status != 200 {
		t.Errorf("login: %d %s", r.Status, r.Raw)
	}
}

func TestAdminCanBowlOnAnyServer(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	cfg := Config{
		DatabaseURL: freshDatabase(t), RedisURL: redis, BallInterval: time.Second,
		AdminEmail: adminEmail, AdminPassword: adminPassword,
	}
	servers := []*running{boot(t, cfg), boot(t, cfg)}
	servers[0].reaches(t, 1)
	admin := login(t, servers[0], adminEmail, adminPassword)
	fan := joinAt(t, servers[1], 0)
	// One click after another, landing on alternate servers.
	last := 0
	for i := range 12 {
		r := call(t, servers[i%2], "POST", "/api/matches/demo/simulate", admin.Token, nil)
		if r.Status != 200 || r.Ball.Seq <= last {
			t.Fatalf("click %d on server %d: %d %s", i, i%2, r.Status, r.Raw)
		}
		last = r.Ball.Seq
	}
	fan.has(t, last+2) // and the match goes on by itself afterwards
	inOrder(t, "fan", fan.got(), 0)
}
