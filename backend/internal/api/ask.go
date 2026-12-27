package api

import (
	"context"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ask"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/limit"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const maxQuestion = 200

func (a *API) ask(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	var body struct{ Question string }
	if !read(w, r, &body) {
		return
	}
	question := cleanMessage(body.Question)
	switch {
	case question == "":
		fail(w, http.StatusBadRequest, "Write a question first.")
		return
	case utf8.RuneCountInString(question) > maxQuestion:
		fail(w, http.StatusBadRequest, fmt.Sprintf("That question is too long. Use at most %d characters.", maxQuestion))
		return
	}
	if seconds := tooFast(r.Context(), a.AskRate, "ask:"+currentUser(r).ID); seconds > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		fail(w, http.StatusTooManyRequests, fmt.Sprintf("You can ask %d questions a minute. Try again in %ds.", a.AskRate.Max, seconds))
		return
	}
	data, err := a.matchData(r.Context(), feed)
	if err != nil {
		broken(w, r, err)
		return
	}
	reply(w, http.StatusOK, a.Desk.Answer(r.Context(), data, question))
}

// tooFast returns how many seconds someone has to wait, or 0 if they may go on. If Redis
// is down nobody has to wait.
func tooFast(ctx context.Context, rate *limit.Rate, key string) (seconds int) {
	wait, err := rate.Take(ctx, key)
	if err != nil {
		slog.Warn("actions cannot be counted", "err", err)
		return 0
	}
	return int((wait + time.Second - 1) / time.Second)
}

// matchData reads the match so far from the database, where the answers have to come from.
func (a *API) matchData(ctx context.Context, feed *live.Feed) (*ask.Data, error) {
	fixture, balls, err := a.Store.Fixture(ctx, feed.ID)
	if err != nil {
		return nil, err
	}
	last := ""
	if len(balls) > 0 && balls[0].Loop > 1 {
		if last, err = a.resultOf(ctx, fixture, balls[0].Loop-1); err != nil {
			return nil, err
		}
	}
	return ask.Load(&fixture.Match, balls, last)
}

// results remembers how finished matches ended. That only changes if staff do, for example, give
// a team another name.
type results struct{ sync.Map }

func (a *API) resultOf(ctx context.Context, f *store.Fixture, loop int) (string, error) {
	key := fmt.Sprint(f.ID, " ", loop, " ", f.ResetSeq)
	if known, ok := a.results.Load(key); ok {
		return known.(string), nil
	}
	balls, err := a.Store.Loop(ctx, f.ID, loop, math.MaxInt32)
	if err != nil {
		return "", err
	}
	state, err := cricket.Replay(&f.Match, balls)
	if err != nil {
		return "", nil // it was played with other players, so we do not know how to put it
	}
	a.results.Store(key, string(state.Result))
	return string(state.Result), nil
}

func (a *API) commentary(w http.ResponseWriter, r *http.Request) {
	if feed := a.feed(w, chi.URLParam(r, "id")); feed != nil {
		history := feed.Stories()
		reply(w, http.StatusOK, map[string]any{"lines": history.Lines, "summaries": history.Summaries})
	}
}
