package api

import (
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// fiveView is a fan's five and how it is doing.
type fiveView struct {
	Loop    int `json:"loop"`
	Innings int `json:"innings"` // it counts from this over on
	Over    int `json:"over"`
	cricket.Five
	Rival       cricket.Five `json:"rival"`
	Points      float64      `json:"points"`
	RivalPoints float64      `json:"rivalPoints"`
	// Base is what the players had when it began to count, so that the page can go on counting
	// with every ball. Null until then, and for a match that is over.
	Base map[string]int `json:"base"`
	Rank int            `json:"rank"` // 0 while there is none
	Of   int            `json:"of"`
}

func (a *API) viewOf(r *http.Request, feed *live.Feed, f store.Five) (view fiveView, known bool, err error) {
	view = fiveView{Loop: f.Loop, Innings: f.Innings, Over: f.Over, Five: f.Five, Rival: f.Rival}
	switch state := feed.State(); {
	case f.Loop > state.Loop:
		return view, true, nil
	case f.Loop == state.Loop:
		if view.Base = state.Base(f.OverID); view.Base != nil {
			view.Points, view.RivalPoints = f.Earned(state.Points, view.Base), f.Rival.Earned(state.Points, view.Base)
		}
		view.Rank, view.Of = feed.Fives.Place(f.Loop, view.Points)
		return view, true, nil
	case f.Points == nil:
		return view, false, nil // that match was cut short
	}
	view.Points, view.RivalPoints = *f.Points, *f.RivalPoints
	view.Rank, view.Of, err = a.Store.FinalPlace(r.Context(), feed.ID, f.Loop, view.Points)
	return view, true, err
}

// ownFives is the five a fan plays with now, and how the one before did.
func (a *API) ownFives(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	saved, err := a.Store.FivesBy(r.Context(), feed.ID, currentUser(r).ID)
	if err != nil {
		broken(w, r, err)
		return
	}
	list := []fiveView{}
	for _, f := range saved {
		view, known, err := a.viewOf(r, feed, f)
		if err != nil {
			broken(w, r, err)
			return
		}
		if known {
			list = append(list, view)
		}
	}
	reply(w, http.StatusOK, map[string]any{"fives": list})
}

// addFive saves a five for a fan. From which over it counts is up to us: the next one that
// nobody has seen a ball of.
func (a *API) addFive(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	var five cricket.Five
	if !read(w, r, &five) {
		return
	}
	err := store.ErrOverStarted
	var saved store.Five
	// Our scoreboard may be a moment behind the database, which has the last word.
	for try := 0; try < 4 && errors.Is(err, store.ErrOverStarted); try++ {
		if try > 0 {
			if err := feed.Sync(r.Context()); err != nil {
				broken(w, r, err)
				return
			}
		}
		fixture, state := feed.Fixture(), feed.State()
		if err := five.Check(&fixture.Match); err != nil {
			fail(w, http.StatusBadRequest, err.Error())
			return
		}
		from := state.FiveStart(&fixture.Match, fixture.Repeats)
		if fixture.Phase == store.Finished || from.Loop > state.Loop && !fixture.Repeats {
			fail(w, http.StatusConflict, "This match has no over left for a new five.")
			return
		}
		saved = store.Five{OverID: from, Five: five, Rival: cricket.Rival(&fixture.Match, state, from, cricket.SecureRng)}
		err = a.Store.AddFive(r.Context(), feed.ID, currentUser(r).ID, &saved)
	}
	switch {
	case errors.Is(err, store.ErrOverStarted):
		fail(w, http.StatusConflict, "An over has just started. Please try again.")
	case errors.Is(err, store.ErrHasFive):
		fail(w, http.StatusConflict, "You already have a five for this match.")
	case err != nil:
		broken(w, r, err)
	default:
		feed.Fives.Nudge()
		view, _, err := a.viewOf(r, feed, saved)
		if err != nil {
			broken(w, r, err)
			return
		}
		reply(w, http.StatusCreated, map[string]fiveView{"five": view})
	}
}

// form is how the players have done lately, for whoever is picking a five.
func (a *API) form(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	form, err := feed.Form(r.Context())
	if err != nil {
		broken(w, r, err)
		return
	}
	reply(w, http.StatusOK, form)
}
