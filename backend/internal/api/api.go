// Package api is the web address book: which URL does what.
package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ask"
	"github.com/jamvi08/krikbuzz-live/backend/internal/auth"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/limit"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/moderation"
	"github.com/jamvi08/krikbuzz-live/backend/internal/rooms"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

type API struct {
	Rooms *rooms.Rooms // the matches
	Hub   *live.Hub
	Auth  *auth.Auth
	Store *store.Store
	// ChatRate is how fast one fan may write. Moderator is nil if there is no AI.
	ChatRate  *limit.Rate
	Moderator *moderation.Moderator
	Messenger *live.Redis
	// AskRate is how fast one fan may ask the Desk questions about the match.
	AskRate *limit.Rate
	Desk    *ask.Desk
	// ClientHeader is where the proxy in front of us writes a fan's own address. Empty means
	// that there is no proxy: then a fan could write anything there, and we do not look.
	ClientHeader string

	// Post sends the emails. It is nil on a server that has no key for that.
	Post *Post

	results results
}

func (a *API) Handler() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Get("/ws", a.watch)
	r.Route("/api", func(r chi.Router) {
		r.Use(fromAnySite, middleware.Compress(5), middleware.SetHeader("Cache-Control", "no-store"))
		r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
			reply(w, http.StatusOK, map[string]string{"status": "ok"})
		})
		r.Get("/matches", a.matches)
		r.Get("/matches/{id}", a.match)
		r.Get("/matches/{id}/balls", a.balls)
		r.Get("/matches/{id}/leaderboard", a.leaderboard)
		r.Get("/matches/{id}/form", a.form)
		r.Get("/matches/{id}/chat", a.chat)
		r.Get("/matches/{id}/commentary", a.commentary)
		r.Get("/matches/{id}/alerts", a.alertKey)
		r.Get("/matches/{id}/card", a.card)
		r.Delete("/matches/{id}/alerts", a.alertsOff)

		r.Get("/teams", a.teams)
		r.Get("/teams/{team}", a.team)
		r.Get("/players/{player}", a.player)
		r.Get("/players/{player}/scores", a.olderScores)
		r.Get("/photos/{photo}", a.photo)

		r.Post("/auth/signup", a.signUp)
		r.Post("/auth/login", a.login)
		r.Post("/auth/forgot", a.forgot)
		r.Post("/auth/reset", a.reset)

		r.Group(func(r chi.Router) {
			r.Use(a.signedIn)
			r.Get("/auth/me", a.me)
			r.Post("/auth/confirm", a.confirm)
			r.Post("/auth/confirm/send", a.sendConfirm)
			r.Get("/matches/{id}/predictions", a.ownPredictions)
			r.Post("/matches/{id}/predictions", a.predict)
			r.Get("/matches/{id}/five", a.ownFives)
			r.Post("/matches/{id}/five", a.addFive)
			r.Post("/matches/{id}/chat", a.say)
			r.Post("/matches/{id}/ask", a.ask)
			r.Post("/matches/{id}/alerts", a.alertsOn)
			r.With(adminOnly).Post("/matches/{id}/simulate", a.simulate)
			r.Route("/admin", a.staff)
		})
	})
	r.NotFound(func(w http.ResponseWriter, _ *http.Request) { fail(w, http.StatusNotFound, "Not found.") })
	r.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) {
		fail(w, http.StatusMethodNotAllowed, "That method is not allowed here.")
	})
	return r
}

// fromAnySite lets pages on other addresses use the API (CORS). That is safe, because no cookie
// is involved: a page can only do what the token it already has allows.
func fromAnySite(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Access-Control-Expose-Headers", "Retry-After")
		if r.Method == http.MethodOptions { // the browser asks first
			h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE")
			h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			h.Set("Access-Control-Max-Age", "7200")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// client is the address a request came from.
func (a *API) client(r *http.Request) string {
	if a.ClientHeader != "" {
		if ip := r.Header.Get(a.ClientHeader); ip != "" {
			return ip
		}
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	return ip
}

type teamSummary struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Short string `json:"short"`
}

type scoreSummary struct {
	Batting string `json:"batting"`
	Innings int    `json:"innings"`
	Runs    int    `json:"runs"`
	Wickets int    `json:"wickets"`
	Balls   int    `json:"balls"`
	Overs   string `json:"overs"`
}

type matchSummary struct {
	ID      string        `json:"id"`
	Title   string        `json:"title"`
	Venue   string        `json:"venue"`
	Overs   int           `json:"overs"`
	Status  string        `json:"status"` // upcoming, live, paused or finished
	Teams   []teamSummary `json:"teams"`
	Score   scoreSummary  `json:"score"`
	LastSeq int           `json:"lastSeq"`
	Result  cricket.Maybe `json:"result"`
	// First is the score of the first innings, once the second is under way.
	First    *scoreSummary `json:"first"`
	StartsAt *string       `json:"startsAt"`
	Note     string        `json:"note"`
}

func scoreOf(inn *cricket.Innings) scoreSummary {
	return scoreSummary{inn.Batting, inn.Number, inn.Runs, inn.Wickets, inn.Balls, cricket.OversText(inn.Balls)}
}

func summarize(feed *live.Feed) matchSummary {
	m, state, status := feed.Match(), feed.State(), feed.Status()
	summary := matchSummary{
		ID: m.ID, Title: m.Title, Venue: m.Venue, Overs: m.Overs, Status: status.Phase, LastSeq: state.Seq,
		Score: scoreOf(state.Current()), Result: state.Result, StartsAt: status.StartsAt, Note: status.Note,
	}
	if len(state.Innings) == 2 {
		first := scoreOf(&state.Innings[0])
		summary.First = &first
	}
	for _, t := range m.Teams {
		summary.Teams = append(summary.Teams, teamSummary{t.ID, t.Name, t.Short})
	}
	return summary
}

func (a *API) matches(w http.ResponseWriter, _ *http.Request) {
	list := []matchSummary{}
	for _, room := range a.Rooms.All() {
		if room.Feed.Fixture().Shown {
			list = append(list, summarize(room.Feed))
		}
	}
	reply(w, http.StatusOK, map[string]any{"matches": list})
}

func (a *API) match(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	now := feed.Snapshot(0)
	inn := now.State.Current()
	reply(w, http.StatusOK, map[string]any{
		"match": now.Match, "state": now.State, "status": feed.Status(), "runRate": cricket.RunRate(inn.Runs, inn.Balls), "fans": feed.Fans(),
	})
}

func (a *API) balls(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	since, ok := parseSince(w, r)
	if !ok {
		return
	}
	from := 0
	if since != nil {
		from = *since
	}
	balls, err := feed.Since(r.Context(), from)
	if err != nil {
		broken(w, r, err)
		return
	}
	if balls == nil {
		balls = []live.Delivery{}
	}
	reply(w, http.StatusOK, map[string]any{"balls": balls})
}

// simulate bowls the next ball at once instead of waiting for the timetable. It
// cannot pause the match, so the promise of a ball every 3 seconds always holds.
func (a *API) simulate(w http.ResponseWriter, r *http.Request) {
	room := a.shown(chi.URLParam(r, "id"))
	if room == nil {
		fail(w, http.StatusNotFound, "No match with that id.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	ball, err := room.Runner.BowlNow(ctx)
	if err != nil {
		refuse(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]cricket.Ball{"ball": ball})
}

func (a *API) watch(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, r.URL.Query().Get("matchId"))
	if feed == nil {
		return
	}
	since, ok := parseSince(w, r)
	if !ok {
		return
	}
	a.Hub.Serve(w, r, feed, since)
}

// shown returns the room of a match, or nil if there is none that fans may see.
func (a *API) shown(id string) *rooms.Room {
	room := a.Rooms.Room(id)
	if room == nil || !room.Feed.Fixture().Shown {
		return nil
	}
	return room
}

func (a *API) feed(w http.ResponseWriter, id string) *live.Feed {
	room := a.shown(id)
	if room == nil {
		fail(w, http.StatusNotFound, "No match with that id.")
		return nil
	}
	return room.Feed
}

// parseSince returns nil when there is no since, which is different from since=0.
func parseSince(w http.ResponseWriter, r *http.Request) (since *int, ok bool) {
	raw := r.URL.Query().Get("since")
	if raw == "" {
		return nil, true
	}
	n, err := strconv.ParseUint(raw, 10, 31)
	if err != nil {
		fail(w, http.StatusBadRequest, "since must be a whole number, 0 or more.")
		return nil, false
	}
	seq := int(n)
	return &seq, true
}

func reply(w http.ResponseWriter, status int, body any) {
	data, err := json.Marshal(body)
	if err != nil {
		slog.Error("encoding a reply", "err", err)
		status, data = http.StatusInternalServerError, []byte(`{"error":"Something went wrong on our side."}`)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	w.Write(data)
}

func fail(w http.ResponseWriter, status int, message string) {
	reply(w, status, map[string]string{"error": message})
}
