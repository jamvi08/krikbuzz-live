package live

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
)

const (
	pingEvery    = 25 * time.Second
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
	defer h.open.Done()
	defer h.fans.Add(-1)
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
// leaderboard and the chat have bookmarks too, but balls go first: after anything else
// is sent, the loop looks for a new ball again.
// It returns when ctx ends or the fan can no longer be reached.
func (h *Hub) follow(ctx context.Context, conn *websocket.Conn, feed *Feed, since *int) {
	seq := 0
	if since != nil && *since <= feed.State().Seq {
		seq = *since
	} else {
		// A first visit, or a number we have never given out: send the whole scoreboard.
		state, recent := feed.Snapshot(snapshotSize)
		if sendJSON(conn, snapshot{"snapshot", feed.Match, state, recent}) != nil {
			return
		}
		seq = state.Seq
	}

	ping := time.NewTicker(pingEvery)
	defer ping.Stop()
	ready, shown, heard := false, 0, int64(-1)
	for ctx.Err() == nil {
		balls, more, ok := feed.After(seq)
		if !ok {
			var err error
			if balls, err = feed.Since(ctx, seq); err != nil {
				if ctx.Err() == nil {
					slog.Error("replay failed", "match", feed.Match.ID, "since", seq, "err", err)
				}
				return
			}
		}
		for _, b := range balls {
			if send(conn, b.JSON) != nil {
				return
			}
			seq = b.Ball.Seq
		}
		if len(balls) > 0 {
			continue // more may have been bowled while we were sending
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
		messages, newChat := feed.Chat.After(heard)
		switch {
		case messages != nil && heard < 0: // just arrived: the end of the conversation in one go
			if sendJSON(conn, newChatHistory(messages)) != nil {
				return
			}
			heard = 0
			if len(messages) > 0 {
				heard = messages[len(messages)-1].id
			}
			continue
		case len(messages) > 0:
			if send(conn, messages[0].json) != nil {
				return
			}
			heard = messages[0].id
			continue
		}
		select {
		case <-more:
		case <-newBoard:
		case <-newChat:
		case <-ping.C:
			go pingFan(conn)
		case <-ctx.Done():
		}
	}
}

type snapshot struct {
	Type   string         `json:"type"`
	Match  *cricket.Match `json:"match"`
	State  *cricket.State `json:"state"`
	Recent []Delivery     `json:"recent"`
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
