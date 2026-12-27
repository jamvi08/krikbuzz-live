package story

import (
	"context"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"strings"
	"sync"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// Archive is where balls are read and stories are kept: Postgres in real life.
type Archive interface {
	BallsWithoutStory(ctx context.Context, matchID string, seq int, kind string) ([]cricket.Ball, error)
	Loop(ctx context.Context, matchID string, loop, seq int) ([]cricket.Ball, error)
	AddStory(ctx context.Context, matchID string, seq int, kind string, body any) error
}

const (
	catchUp     = 60  // how many balls back to look for one without a line
	lookForEnds = 270 // and for an innings without a summary: about two innings
)

// Line is the commentary for one ball.
type Line struct {
	Type    string `json:"type"` // always "commentary"
	MatchID string `json:"matchId"`
	Seq     int    `json:"seq"` // the ball it is about
	Text    string `json:"text"`
	// Live is true if the AI wrote it for this very ball, and false if it comes from the
	// collection the AI wrote for this kind of ball.
	Live bool `json:"live"`
}

// Teller writes about the match as it is played. It works from what is in the database: a
// ball that has no line yet gets one. So nothing it does can hold up a ball, and nothing is
// lost if the server stops in the middle.
type Teller struct {
	MatchID string
	Match   func() *cricket.Match // as it is set up now
	Archive Archive
	State   func() *cricket.State      // the scoreboard now
	Watched func(context.Context) bool // whether anyone would see a fresh line
	Told    func(context.Context)      // called when there is something new
	// The AI for lines and for summaries. Without one there are still lines from the
	// collection, and summaries put together by code.
	Lines, Summaries Asker

	collection Collection
	known      map[string]bool
	turn       map[string]int // which line of each kind comes next
	wake       chan struct{}
	busy       sync.WaitGroup
	mu         sync.Mutex
	writing    map[string]bool // what is being written beside the rest
}

// Prepare gets a Teller ready to Run.
func (t *Teller) Prepare() error {
	collection, err := LoadCollection()
	if err != nil {
		return err
	}
	t.collection, t.known = collection, collection.Words()
	for _, word := range wordsOf(strings.ToLower(LineRules + momentRules + summaryRules + openers)) {
		t.known[word] = true
	}
	t.turn, t.writing, t.wake = map[string]int{}, map[string]bool{}, make(chan struct{}, 1)
	return nil
}

// openers are ways to begin a sentence that the collection may not have.
const openers = ` after although and another at despite chasing batting bowling both but by early earlier even every facing for from
	in it its led late later meanwhile needing no not on only once opening overall powerplay set setting strong solid since so
	steady quick thanks that the their then there these they this those though to together until up when while with wickets
	partnership fours sixes runs overs big biggest closing final finishing explosive fierce clinical crucial key vital half `

// Bowled says that there is a new ball. It never waits.
func (t *Teller) Bowled() {
	select {
	case t.wake <- struct{}{}:
	default: // it is about to look anyway
	}
}

// Run writes until ctx ends. Only the server that bowls calls Bowled, so only that one writes.
func (t *Teller) Run(ctx context.Context) {
	defer t.busy.Wait()
	for {
		select {
		case <-t.wake:
			t.tellLines(ctx)
			t.tellSummaries(ctx)
		case <-ctx.Done():
			return
		}
	}
}

func (t *Teller) log(what string, err error) { slog.Warn(what, "match", t.MatchID, "err", err) }

func (t *Teller) tellLines(ctx context.Context) {
	balls, err := t.Archive.BallsWithoutStory(ctx, t.MatchID, t.State().Seq-catchUp, store.Commentary)
	if err != nil && ctx.Err() == nil {
		t.log("balls without commentary not found, trying again with the next one", err)
	}
	for _, b := range balls {
		if state := t.State(); t.Lines != nil && state.Seq == b.Seq {
			if x := bigMoment(t.Match(), &b, state); x != nil && t.Watched(ctx) {
				t.beside("line", b.Seq, func() {
					text, err := t.fresh(ctx, x)
					if err != nil {
						slog.Info("line from the collection instead", "seq", b.Seq, "why", err)
						text = t.ready(&b)
					}
					t.add(ctx, &b, text, err == nil)
				})
				continue
			}
		}
		if !t.isWriting("line", b.Seq) {
			t.add(ctx, &b, t.ready(&b), false)
		}
	}
}

// ready is the next line in turn from the collection.
func (t *Teller) ready(b *cricket.Ball) string {
	kind := Describe(b).String()
	lines := t.collection[kind]
	if len(lines) == 0 {
		return "" // the page has its own plain words for this
	}
	t.mu.Lock()
	at, begun := t.turn[kind]
	if !begun {
		at = rand.IntN(len(lines))
	}
	t.turn[kind] = at + 1
	t.mu.Unlock()
	text, err := Names(b).fill(lines[at%len(lines)])
	if err != nil {
		t.log("a line of the collection is broken", err)
		return ""
	}
	return text
}

func (t *Teller) add(ctx context.Context, b *cricket.Ball, text string, live bool) {
	if text == "" {
		return
	}
	line := Line{Type: "commentary", MatchID: b.MatchID, Seq: b.Seq, Text: text, Live: live}
	if err := t.Archive.AddStory(ctx, b.MatchID, b.Seq, store.Commentary, line); err != nil {
		if ctx.Err() == nil {
			t.log("commentary not saved, trying again with the next ball", err)
		}
		return
	}
	t.Told(ctx)
}

// beside does something slow without holding up the rest, unless it is being done already.
func (t *Teller) beside(what string, seq int, do func()) {
	key := fmt.Sprint(what, seq)
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.writing[key] {
		return
	}
	t.writing[key] = true
	t.busy.Go(func() {
		do()
		t.mu.Lock()
		defer t.mu.Unlock()
		delete(t.writing, key)
	})
}

func (t *Teller) isWriting(what string, seq int) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.writing[fmt.Sprint(what, seq)]
}

func (t *Teller) tellSummaries(ctx context.Context) {
	ends, err := t.Archive.BallsWithoutStory(ctx, t.MatchID, t.State().Seq-lookForEnds, store.Summary)
	if err != nil {
		if ctx.Err() == nil {
			t.log("summary not written, trying again with the next ball", err)
		}
		return
	}
	// A summary nobody would read can wait: someone who comes later still gets it.
	if len(ends) == 0 || t.Summaries != nil && !t.Watched(ctx) {
		return
	}
	for _, end := range ends {
		t.beside("summary", end.Seq, func() {
			if err := t.tellInnings(ctx, end); err != nil && ctx.Err() == nil {
				t.log("summary not written, trying again with the next ball", err)
			}
		})
	}
}

func (t *Teller) tellInnings(ctx context.Context, end cricket.Ball) error {
	balls, err := t.Archive.Loop(ctx, t.MatchID, end.Loop, end.Seq)
	if err != nil {
		return err
	}
	state, err := cricket.Replay(t.Match(), balls)
	if err != nil {
		return err
	}
	// If the server is stopping this fails, and the next one to bowl will write it.
	if err := t.Archive.AddStory(ctx, t.MatchID, end.Seq, store.Summary, t.summarize(ctx, state)); err != nil {
		return err
	}
	t.Told(ctx)
	return nil
}

// tidy puts a text from the AI in the form we use.
func tidy(text string) string {
	text = strings.Join(strings.Fields(strings.NewReplacer("’", "'", ";", ",").Replace(text)), " ")
	if text != "" && !strings.ContainsAny(text[len(text)-1:], ".!?") {
		text += "."
	}
	return text
}
