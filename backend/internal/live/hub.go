package live

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

const (
	pingEvery    = 25 * time.Second
	beatEvery    = 3 * time.Second  // pages take ten seconds of silence for a dead connection
	writeTimeout = 10 * time.Second // a phone that cannot take a ball for this long is gone
	snapshotSize = 60
)

// Hub holds the WebSocket connections of this server.
type Hub struct {
	ctx  context.Context // ends when the server shuts down
	stop context.CancelFunc
	open sync.WaitGroup
	fans atomic.Int64
}

func NewHub() *Hub {
	ctx, stop := context.WithCancel(context.Background())
	return &Hub{ctx: ctx, stop: stop}
}

func (h *Hub) Fans() int { return int(h.fans.Load()) }

// Close tells every phone to reconnect, and waits until they have been told.
func (h *Hub) Close() {
	h.stop()
	h.open.Wait()
}

// Serve turns the request into a WebSocket and keeps the fan up to date until they
// leave. since is the last ball they saw, or nil on a first visit.
func (h *Hub) Serve(w http.ResponseWriter, r *http.Request, feed *Feed, since *int) {
	// Anyone may watch, from any site: the feed is public and no cookie is involved.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return // Accept has already answered with an error
	}
	h.open.Add(1)
	h.fans.Add(1)
	feed.fans.Add(1)
	defer h.open.Done()
	defer h.fans.Add(-1)
	defer feed.fans.Add(-1)
	defer conn.CloseNow()

	// ctx ends when the fan leaves or the server shuts down.
	ctx, cancel := context.WithCancel(h.ctx)
	defer cancel()
	conn.SetReadLimit(4096)
	go func() {
		// Fans have nothing to say on this connection, but reading is how we notice
		// that they left and how pings get their answers. It must not use ctx: that
		// would cut the line at shutdown before we can say goodbye.
		defer cancel()
		for {
			if _, _, err := conn.Read(context.Background()); err != nil {
				return
			}
		}
	}()

	h.follow(ctx, conn, feed, since)
	if h.ctx.Err() != nil {
		conn.Close(websocket.StatusServiceRestart, "server restarting")
	} else {
		conn.Close(websocket.StatusInternalError, "please reconnect") // does nothing if the fan left
	}
}

// follow is the whole live feed. seq is a bookmark: the last ball this fan was sent.
// Send everything after the bookmark, wait for more, repeat. Catching up after a
// drop and watching live are the same loop, so no ball can fall between the two. The
// status of the match, the leaderboard, the commentary and the chat have bookmarks too, but
// balls go first: after anything else is sent, the loop looks for a new ball again.
// It returns when ctx ends or the fan can no longer be reached.
func (h *Hub) follow(ctx context.Context, conn *websocket.Conn, feed *Feed, since *int) {
	// known is how far this fan's scoreboard is right. Someone new has none, and nor has
	// someone with a number we have never given out.
	seq, known := 0, -1
	if since != nil && *since <= feed.State().Seq {
		seq, known = *since, *since
	}
	ping, beat := time.NewTicker(pingEvery), time.NewTicker(beatEvery)
	defer ping.Stop()
	defer beat.Stop()
	ready, shown, five, quiet := false, 0, 0, false
	var status []byte
	stories := bookmark{feed.Writing, -1, storyHistory}
	chat := bookmark{feed.Chat, -1, chatHistory}
	for ctx.Err() == nil {
		news := feed.Look(seq)
		if known < news.Reset || known < 0 {
			// The scoreboard changed by something else than the next ball, so send all of it. The
			// balls this fan has not been sent still follow: a page skips those it has.
			whole := feed.Snapshot(snapshotSize)
			if sendJSON(conn, whole) != nil {
				return
			}
			if known < 0 {
				seq = whole.State.Seq
			}
			known, quiet = whole.State.Seq, false
			continue
		}
		balls := news.Balls
		if !news.Whole {
			var err error
			if balls, err = feed.Since(ctx, seq); err != nil {
				if ctx.Err() == nil {
					slog.Error("replay failed", "match", feed.ID, "since", seq, "err", err)
				}
				return
			}
			if len(balls) == 0 { // all of them were taken back
				seq = feed.State().Seq
				continue
			}
		}
		for _, b := range balls {
			if send(conn, b.JSON) != nil {
				return
			}
			seq = b.Ball.Seq
		}
		if len(balls) > 0 {
			known, quiet = max(known, seq), false
			continue // more may have been bowled while we were sending
		}
		if !bytes.Equal(status, news.Status) {
			if status = news.Status; send(conn, status) != nil {
				return
			}
			quiet = false
			continue
		}
		if !ready {
			ready = true
			if sendJSON(conn, caughtUp{"ready", seq}) != nil {
				return
			}
		}
		board, version, newBoard := feed.Board.Latest()
		if version != shown {
			if send(conn, board) != nil {
				return
			}
			shown = version
			continue
		}
		fives, version, newFives := feed.Fives.Latest()
		if version != five {
			if send(conn, fives) != nil {
				return
			}
			five = version
			continue
		}
		sent, newStory, err := stories.send(conn, seq)
		if err != nil {
			return
		}
		if sent {
			continue
		}
		sent, newChat, err := chat.send(conn, seq)
		if err != nil {
			return
		}
		if sent {
			continue
		}
		select {
		case <-news.More:
		case <-newBoard:
		case <-newFives:
		case <-newStory:
		case <-newChat:
		case <-beat.C:
			// While nothing is played, this is how a page knows that it is still connected.
			if quiet && sendJSON(conn, map[string]string{"type": "beat"}) != nil {
				return
			}
			quiet = true
		case <-ping.C:
			go pingFan(conn)
		case <-ctx.Done():
		}
	}
}

// caughtUp says the replay is finished and everything after it is live.
type caughtUp struct {
	Type string `json:"type"`
	Seq  int    `json:"seq"`
}

func send(conn *websocket.Conn, data []byte) error {
	ctx, cancel := context.WithTimeout(context.Background(), writeTimeout)
	defer cancel()
	return conn.Write(ctx, websocket.MessageText, data)
}

func sendJSON(conn *websocket.Conn, message any) error {
	data, err := json.Marshal(message)
	if err != nil {
		return err
	}
	return send(conn, data)
}

func pingFan(conn *websocket.Conn) {
	ctx, cancel := context.WithTimeout(context.Background(), writeTimeout)
	defer cancel()
	if conn.Ping(ctx) != nil {
		conn.CloseNow()
	}
}
