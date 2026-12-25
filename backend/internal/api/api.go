// Package api is the web address book: which URL does what.
package api

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
)

type API struct {
	Feeds map[string]*live.Feed
	Order []string // match ids, oldest first
	Hub   *live.Hub
}

func (a *API) Handler() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Get("/ws", a.watch)
	r.Route("/api", func(r chi.Router) {
		r.Use(middleware.Compress(5), middleware.SetHeader("Cache-Control", "no-store"))
		r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
			reply(w, http.StatusOK, map[string]string{"status": "ok"})
		})
		r.Get("/matches", a.matches)
		r.Get("/matches/{id}", a.match)
		r.Get("/matches/{id}/balls", a.balls)
	})
	r.NotFound(func(w http.ResponseWriter, _ *http.Request) { fail(w, http.StatusNotFound, "Not found.") })
	r.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) {
		fail(w, http.StatusMethodNotAllowed, "That method is not allowed here.")
	})
	return r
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
	Status  string        `json:"status"`
	Teams   []teamSummary `json:"teams"`
	Score   scoreSummary  `json:"score"`
	LastSeq int           `json:"lastSeq"`
}

func (a *API) matches(w http.ResponseWriter, _ *http.Request) {
	list := make([]matchSummary, 0, len(a.Order))
	for _, id := range a.Order {
		m, state := a.Feeds[id].Match, a.Feeds[id].State()
		inn := state.Current()
		summary := matchSummary{
			ID: m.ID, Title: m.Title, Venue: m.Venue, Overs: m.Overs, Status: "live", LastSeq: state.Seq,
			Score: scoreSummary{inn.Batting, inn.Number, inn.Runs, inn.Wickets, inn.Balls, cricket.OversText(inn.Balls)},
		}
		for _, t := range m.Teams {
			summary.Teams = append(summary.Teams, teamSummary{t.ID, t.Name, t.Short})
		}
		list = append(list, summary)
	}
	reply(w, http.StatusOK, map[string]any{"matches": list})
}

func (a *API) match(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	state := feed.State()
	inn := state.Current()
	reply(w, http.StatusOK, map[string]any{
		"match": feed.Match, "state": state, "runRate": cricket.RunRate(inn.Runs, inn.Balls), "fans": a.Hub.Fans(),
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
		slog.Error("reading balls", "err", err)
		fail(w, http.StatusInternalServerError, "Something went wrong on our side.")
		return
	}
	if balls == nil {
		balls = []live.Delivery{}
	}
	reply(w, http.StatusOK, map[string]any{"balls": balls})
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

func (a *API) feed(w http.ResponseWriter, id string) *live.Feed {
	feed := a.Feeds[id]
	if feed == nil {
		fail(w, http.StatusNotFound, "No match with that id.")
	}
	return feed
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
