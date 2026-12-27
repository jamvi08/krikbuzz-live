// Package cards keeps the score up to date on the lock screens of iPhones (a "Live Activity").
// An iPhone app may not keep a connection of its own while it is closed, so we tell Apple what
// has changed, and Apple tells all phones that follow the match. We never learn which ones.
// Android does without this: there the app follows the match by itself.
package cards

import (
	"context"
	"errors"
	"log/slog"
	"math"
	"reflect"
	"strconv"
	"strings"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/alerts"
	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/live"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

const (
	// Lasts is how long an iPhone lets a card live. Nobody can still have one after that.
	Lasts = 8 * time.Hour
	// Fresh is how old the news on a card may be before it says so.
	Fresh = 15 * time.Minute
	// afterwards is how long the result stays on the lock screen.
	afterwards = time.Hour
	// between is the least time between two messages, unless something big happens, and
	// betweenLoud that between two loud ones. The demo bowls a ball every 2.5 seconds, and
	// Apple slows down whoever sends too much.
	between     = 5 * time.Second
	betweenLoud = 15 * time.Second
	// turn is how long one server speaks for a match before another may take over.
	turn = 20 * time.Second
)

// Card is what the phone shows. ScoreAttributes.swift in the app has the same names: an iPhone
// silently ignores a message in which one is missing.
type Card struct {
	Title string   `json:"title"` // Konkan Kraits
	Team  string   `json:"team"`  // KOK
	Teams string   `json:"teams"` // KOK v DEC
	Score string   `json:"score"` // 91/4, or empty before the match
	Words string   `json:"words"` // 10.2 overs. Run rate 8.81
	Balls []string `json:"balls"` // of this over: 1, 4, W, wd
	// Done of All legal balls have been bowled, and wickets fell after so many.
	Done   int   `json:"done"`
	All    int   `json:"all"`
	Fallen []int `json:"fallen"`
	// Starts is when the match begins, in seconds since 1970. Null if it has begun or nobody knows.
	Starts *int64 `json:"starts"`
	Live   bool   `json:"live"` // balls are being bowled
	Over   bool   `json:"over"` // nothing more will come
}

// Of is the card of a match as it stands.
func Of(f *store.Fixture, s *cricket.State) Card {
	m, inn := &f.Match, s.Current()
	batting, bowling := m.Team(inn.Batting), m.Team(inn.Bowling)
	c := Card{
		Title: batting.Name, Team: batting.Short, Teams: batting.Short + " v " + bowling.Short,
		Score: strconv.Itoa(inn.Runs) + "/" + strconv.Itoa(inn.Wickets), Words: cricket.OversText(inn.Balls) + " overs. " + alerts.Standing(m, s),
		Balls: append([]string{}, inn.Over.Balls...), Done: inn.Balls, All: m.Overs * 6, Fallen: []int{},
		Live: f.Playing(), Over: s.Result != "" || f.Phase == store.Finished || !f.Shown,
	}
	for _, fall := range inn.FallOf {
		overs, balls, _ := strings.Cut(fall.Overs, ".")
		o, _ := strconv.Atoi(overs)
		b, _ := strconv.Atoi(balls)
		c.Fallen = append(c.Fallen, o*6+b)
	}
	switch {
	case s.Result != "":
		c.Words, c.Balls = string(s.Result), []string{}
	case f.Phase == store.Upcoming:
		c.Title, c.Score, c.Balls, c.Words = f.Title, "", []string{}, join(f.Note, "Starts soon")
		if f.StartsAt != nil {
			at := f.StartsAt.Unix()
			c.Starts, c.Words = &at, f.Note
		}
	case f.Phase == store.Paused:
		c.Words = join(f.Note, "Play is paused")
	case f.Phase == store.Finished:
		c.Words = join(f.Note, "The match was ended early")
	}
	return c
}

func join(note, otherwise string) string {
	if note != "" {
		return note
	}
	return otherwise
}

// big says whether a fan wants to know this at once.
func big(before, now Card) bool {
	if now.Over != before.Over || now.Live != before.Live || now.Title != before.Title || len(now.Fallen) != len(before.Fallen) {
		return true
	}
	if len(now.Balls) == 0 || now.Done == before.Done && len(now.Balls) == len(before.Balls) {
		return false
	}
	last := now.Balls[len(now.Balls)-1]
	return last == "4" || last == "6"
}

// Directory remembers the channel of each match: Postgres in real life.
type Directory interface {
	CardChannel(ctx context.Context, matchID string, within time.Duration) (string, error)
	AskCard(ctx context.Context, matchID string) (string, error)
	SaveCard(ctx context.Context, matchID, channel string) (string, error)
	EndCards(ctx context.Context, matchID string, before time.Time) error
	ForgetCard(ctx context.Context, matchID, channel string) error
}

// Sender keeps the cards of one match up to date.
type Sender struct {
	Feed      *live.Feed
	Apple     *Apple
	Directory Directory
	// Turn says whether this server may speak for the match now. The others stay quiet.
	Turn func(ctx context.Context, name string, hold time.Duration) bool
	// Between is the least time between two messages; 0 for the usual one.
	Between time.Duration
}

// Channel returns the channel that a phone has to listen to, and makes it for the first one.
func (s *Sender) Channel(ctx context.Context) (string, error) {
	channel, err := s.Directory.AskCard(ctx, s.Feed.ID)
	if err != nil || channel != "" {
		return channel, err
	}
	if channel, err = s.Apple.Open(ctx); err != nil {
		return "", err
	}
	return s.Directory.SaveCard(ctx, s.Feed.ID, channel)
}

func (s *Sender) now() (Card, <-chan struct{}) {
	more := s.Feed.Look(math.MaxInt).More // first, so that nothing slips in between
	return Of(s.Feed.Fixture(), s.Feed.State()), more
}

// Run sends every change until ctx ends. Small ones that come quickly go out together.
func (s *Sender) Run(ctx context.Context) {
	gap := between
	if s.Between > 0 {
		gap = s.Between
	}
	last, more := s.now() // whoever opens a card now gets this from the app
	var sent, loud time.Time
	for {
		card, next := s.now()
		more = next
		var later <-chan time.Time
		if !reflect.DeepEqual(card, last) {
			matters := big(last, card)
			if wait := time.Until(sent.Add(gap)); matters || wait <= 0 {
				last, sent = card, time.Now()
				shout := matters && (card.Over || time.Since(loud) >= betweenLoud)
				if s.tell(ctx, card, shout) && shout {
					loud = time.Now()
				}
				continue
			} else {
				later = time.After(wait)
			}
		}
		select {
		case <-more:
		case <-later:
		case <-ctx.Done():
			return
		}
	}
}

func (s *Sender) tell(ctx context.Context, card Card, loud bool) bool {
	if !s.Turn(ctx, s.Feed.ID, turn) {
		return false
	}
	now := time.Now()
	channel, err := s.Directory.CardChannel(ctx, s.Feed.ID, Lasts)
	if err == nil && channel == "" {
		return false // nobody has a card
	}
	if err == nil {
		err = s.Apple.Tell(ctx, channel, card, loud, now)
	}
	switch {
	case errors.Is(err, ErrNoChannel):
		slog.Warn("a new channel is needed for the cards", "match", s.Feed.ID, "err", err)
		err = s.Directory.ForgetCard(ctx, s.Feed.ID, channel)
	case err == nil && card.Over: // every card has ended with this message
		err = s.Directory.EndCards(ctx, s.Feed.ID, now)
	}
	if err != nil && ctx.Err() == nil {
		slog.Warn("the cards on iPhones are behind", "match", s.Feed.ID, "err", err)
	}
	return err == nil
}
