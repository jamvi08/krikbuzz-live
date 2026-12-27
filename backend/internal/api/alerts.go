package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/alerts"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// alerts finds the sender for the match, or answers 404 itself.
func (a *API) alerts(w http.ResponseWriter, r *http.Request) *alerts.Alerts {
	room := a.shown(chi.URLParam(r, "id"))
	if room == nil || room.Alerts == nil {
		fail(w, http.StatusNotFound, "There are no alerts for this match.")
		return nil
	}
	return room.Alerts
}

// alertKey gives a browser what it needs to accept alerts from this server.
func (a *API) alertKey(w http.ResponseWriter, r *http.Request) {
	if sender := a.alerts(w, r); sender != nil {
		reply(w, http.StatusOK, map[string]string{"key": sender.PublicKey})
	}
}

// alertsOn takes what the browser's PushSubscription turns into as JSON, and whether the fan
// wants the score after every over too.
func (a *API) alertsOn(w http.ResponseWriter, r *http.Request) {
	sender := a.alerts(w, r)
	if sender == nil {
		return
	}
	var body struct {
		Endpoint string
		Keys     struct{ P256dh, Auth string }
		Overs    bool
	}
	if !read(w, r, &body) {
		return
	}
	phone := store.Phone{Endpoint: body.Endpoint, P256dh: body.Keys.P256dh, Auth: body.Keys.Auth, Overs: body.Overs}
	if err := sender.Check(phone); err != nil {
		fail(w, http.StatusBadRequest, "Sorry, "+err.Error()+".")
		return
	}
	until, err := a.Store.SavePhone(r.Context(), chi.URLParam(r, "id"), currentUser(r).ID, phone, alerts.Last)
	if err != nil {
		broken(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]string{"until": cricket.Timestamp(until)})
}

// alertsOff needs no sign-in: only the phone itself knows its address, and someone who has
// signed out must still be able to stop the alerts.
func (a *API) alertsOff(w http.ResponseWriter, r *http.Request) {
	if a.alerts(w, r) == nil {
		return
	}
	var body struct{ Endpoint string }
	if !read(w, r, &body) {
		return
	}
	if err := a.Store.RemovePhone(r.Context(), chi.URLParam(r, "id"), body.Endpoint); err != nil {
		broken(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]bool{"off": true})
}
