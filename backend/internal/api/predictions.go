package api

import (
	"errors"
	"fmt"
	"net/http"
	"slices"

	"github.com/go-chi/chi/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const (
	boardLimit = 100
	ownLimit   = 10
)

func (a *API) predict(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	fixture := feed.Fixture()
	var body struct {
		Innings, Over int
		Bucket        string
	}
	if !read(w, r, &body) {
		return
	}
	switch {
	case !slices.Contains(cricket.Buckets, body.Bucket):
		fail(w, http.StatusBadRequest, "bucket must be 0-5, 6-10 or 11+.")
		return
	case body.Innings != 1 && body.Innings != 2:
		fail(w, http.StatusBadRequest, "innings must be 1 or 2.")
		return
	case body.Over < 1 || body.Over > fixture.Overs:
		fail(w, http.StatusBadRequest, fmt.Sprintf("over must be a number from 1 to %d.", fixture.Overs))
		return
	}

	// This server's scoreboard may be a moment behind, so it only works out which over is
	// meant. The database has the last word on whether that over has started.
	state := feed.State()
	over, open := state.OpenOver(&fixture.Match, body.Innings, body.Over)
	if fixture.Phase == store.Finished || over.Loop > state.Loop && !fixture.Repeats {
		open = false // there is no next match
	}
	err := store.ErrOverStarted
	if open {
		err = a.Store.AddPrediction(r.Context(), feed.ID, currentUser(r).ID, over, body.Bucket)
	}
	switch {
	case errors.Is(err, store.ErrOverStarted):
		fail(w, http.StatusConflict, fmt.Sprintf("Too late: predictions for over %d are closed.", body.Over))
	case errors.Is(err, store.ErrAlreadyPredicted):
		fail(w, http.StatusConflict, fmt.Sprintf("You have already predicted over %d.", body.Over))
	case err != nil:
		broken(w, r, err)
	default:
		reply(w, http.StatusCreated, map[string]store.Prediction{"prediction": {
			Loop: over.Loop, Innings: over.Innings, Over: over.Over, Bucket: body.Bucket,
		}})
	}
}

// ownPredictions is what a fan sees of themselves: their latest picks and their place.
func (a *API) ownPredictions(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	picks, err := a.Store.PredictionsBy(r.Context(), feed.ID, currentUser(r).ID, ownLimit)
	if err != nil {
		broken(w, r, err)
		return
	}
	standing, err := a.Store.StandingOf(r.Context(), feed.ID, currentUser(r).ID)
	if err != nil {
		broken(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]any{"predictions": picks, "standing": standing})
}

func (a *API) leaderboard(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	// Read fresh every time: whoever has seen the last ball of an over also gets its points.
	top, err := a.Store.Standings(r.Context(), feed.ID, boardLimit)
	if err != nil {
		broken(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]any{"leaderboard": top})
}
