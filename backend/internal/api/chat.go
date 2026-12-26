package api

import (
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/moderation"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const maxMessage = 280

// cleanMessage puts a message on one line, without characters that would upset the
// screen of whoever reads it.
func cleanMessage(raw string) string {
	text := strings.Map(func(r rune) rune {
		switch {
		case unicode.IsSpace(r):
			return ' '
		case unicode.IsControl(r), unicode.Is(unicode.Bidi_Control, r), r == utf8.RuneError:
			return -1
		}
		return r
	}, raw)
	if !strings.ContainsFunc(text, func(r rune) bool { return unicode.IsGraphic(r) && !unicode.IsSpace(r) }) {
		return "" // only spaces and invisible characters
	}
	return strings.TrimSpace(text)
}

func (a *API) say(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	var body struct{ Text string }
	if !read(w, r, &body) {
		return
	}
	text := cleanMessage(body.Text)
	switch {
	case text == "":
		fail(w, http.StatusBadRequest, "Write a message first.")
		return
	case utf8.RuneCountInString(text) > maxMessage:
		fail(w, http.StatusBadRequest, fmt.Sprintf("That message is too long. Use at most %d characters.", maxMessage))
		return
	}

	// The cheapest check comes first, and what it stops does not count towards the limit.
	const refused = "That message looks abusive, so it was not sent."
	if moderation.HasAbuse(text) {
		fail(w, http.StatusUnprocessableEntity, refused)
		return
	}
	user := currentUser(r)
	wait, err := a.ChatRate.Take(r.Context(), "chat:"+user.ID)
	if err != nil {
		slog.Warn("chat messages cannot be counted", "err", err)
	}
	if wait > 0 {
		seconds := int((wait + time.Second - 1) / time.Second)
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		fail(w, http.StatusTooManyRequests, fmt.Sprintf("You can send %d messages every %d seconds. Try again in %ds.",
			a.ChatRate.Max, int(a.ChatRate.Window.Seconds()), seconds))
		return
	}
	if a.Moderator != nil && a.Moderator.Abusive(r.Context(), text) {
		fail(w, http.StatusUnprocessableEntity, refused)
		return
	}

	message, err := a.Store.AddMessage(r.Context(), feed.Match.ID, user, text)
	if err != nil {
		broken(w, r, err)
		return
	}
	feed.Chat.Nudge()
	if err := a.Messenger.ChatSaved(r.Context(), feed.Match.ID); err != nil {
		slog.Warn("other servers will find this message by themselves", "err", err)
	}
	reply(w, http.StatusCreated, map[string]store.ChatMessage{"message": message})
}

func (a *API) chat(w http.ResponseWriter, r *http.Request) {
	feed := a.feed(w, chi.URLParam(r, "id"))
	if feed == nil {
		return
	}
	messages, err := a.Store.LatestMessages(r.Context(), feed.Match.ID, live.HistorySize)
	if err != nil {
		broken(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]any{"messages": messages})
}
