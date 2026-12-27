package app

import (
	"net/http"
	"strings"
	"testing"
)

// The page and the API may live on different addresses.
func TestPagesOnOtherAddresses(t *testing.T) {
	t.Parallel()
	a := boot(t, Config{DatabaseURL: freshDatabase(t), BallInterval: slow})
	for _, path := range []string{"/api/auth/login", "/api/matches/demo/alerts"} {
		req, _ := http.NewRequest("OPTIONS", "http://"+a.Addr+path, nil)
		req.Header.Set("Origin", "https://elsewhere.example")
		req.Header.Set("Access-Control-Request-Method", "DELETE")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		h := res.Header
		if res.StatusCode != 204 || h.Get("Access-Control-Allow-Origin") != "*" || !strings.Contains(h.Get("Access-Control-Allow-Methods"), "DELETE") ||
			!strings.Contains(h.Get("Access-Control-Allow-Headers"), "Authorization") {
			t.Errorf("%s: %d %v", path, res.StatusCode, h)
		}
	}
	// Refusals must be readable too, or the page could not say what is wrong.
	r := call(t, a, "POST", "/api/matches/demo/chat", "", fields{"text": "hello"})
	if r.Status != 401 || r.Header.Get("Access-Control-Allow-Origin") != "*" || r.Header.Get("Access-Control-Allow-Credentials") != "" {
		t.Errorf("%d %v", r.Status, r.Header)
	}
}

// Behind a proxy all fans seem to come from one place. Wrong passwords by one of them must
// not lock out the others, and nobody may choose their own address when there is no proxy.
func TestFansBehindAProxyAreToldApart(t *testing.T) {
	t.Parallel()
	redis, _ := startRedis(t)
	tries := func(a *running, address string, n int) (status int) {
		for range n {
			req, _ := http.NewRequest("POST", "http://"+a.Addr+"/api/auth/login", strings.NewReader(`{"email":"meera@example.com","password":"wrong!"}`))
			req.Header.Set("X-Real-IP", address)
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			status = res.StatusCode
		}
		return status
	}
	behind := boot(t, Config{DatabaseURL: freshDatabase(t), RedisURL: redis, BallInterval: slow, ClientHeader: "X-Real-IP"})
	if got := tries(behind, "203.0.113.1", 11); got != 429 {
		t.Errorf("the 11th wrong password: %d, want 429", got)
	}
	if got := tries(behind, "203.0.113.2", 1); got != 401 {
		t.Errorf("somebody else: %d, want 401", got)
	}
	redis, _ = startRedis(t)
	open := boot(t, Config{DatabaseURL: freshDatabase(t), RedisURL: redis, BallInterval: slow})
	tries(open, "203.0.113.3", 10)
	if got := tries(open, "203.0.113.4", 1); got != 429 {
		t.Errorf("a made up address without a proxy: %d, want 429", got)
	}
}
