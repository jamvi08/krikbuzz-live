package api

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cards"
)

// card gives an iPhone what it needs for the score on its lock screen: the card as it is now,
// and the channel at Apple that brings the rest. Without a key for Apple the channel is null.
func (a *API) card(w http.ResponseWriter, r *http.Request) {
	room := a.shown(chi.URLParam(r, "id"))
	if room == nil {
		fail(w, http.StatusNotFound, "No match with that id.")
		return
	}
	var channel *string
	if room.Cards != nil {
		id, err := room.Cards.Channel(r.Context())
		if err != nil {
			slog.Error("no card for an iPhone", "match", room.Feed.ID, "err", err)
			fail(w, http.StatusServiceUnavailable, "The card is not available right now. Try again in a minute.")
			return
		}
		channel = &id
	}
	reply(w, http.StatusOK, map[string]any{"channel": channel, "card": cards.Of(room.Feed.Fixture(), room.Feed.State())})
}
