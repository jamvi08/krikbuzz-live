import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Ball, ServerMessage } from '../shared/types.ts';
import type { MatchFeed } from './feed.ts';
import { parseSince } from './since.ts';

const PING_MS = 25_000;
/** A phone this far behind is better off reconnecting and replaying. */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

interface Fan {
  ws: WebSocket;
  /** Last ball sent to this fan. */
  seq: number;
  /** False while replaying; live balls are skipped then because the replay will include them. */
  live: boolean;
  alive: boolean;
}

export class Hub {
  private wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  private rooms = new Map<string, Set<Fan>>();
  private pinger: NodeJS.Timeout;

  constructor(private feeds: Map<string, MatchFeed>) {
    for (const [id, feed] of feeds) {
      this.rooms.set(id, new Set());
      feed.onBall((ball) => this.broadcast(id, ball));
    }
    this.pinger = setInterval(() => this.dropDeadFans(), PING_MS);
  }

  attach(server: Server) {
    server.on('upgrade', (req, socket, head) => this.upgrade(req, socket, head));
  }

  fans(matchId: string) {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  async close() {
    clearInterval(this.pinger);
    for (const room of this.rooms.values()) for (const fan of room) fan.ws.close(1012, 'server restarting');
    this.wss.close();
  }

  private upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const reject = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.on('error', () => socket.destroy());
    if (url.pathname !== '/ws') return reject('404 Not Found');
    const feed = this.feeds.get(url.searchParams.get('matchId') ?? '');
    if (!feed) return reject('404 Not Found');
    const since = parseSince(url.searchParams.get('since'));
    if (since === 'invalid') return reject('400 Bad Request');
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.join(ws, feed, since).catch((err) => {
        console.error('hub: replay failed:', err.message);
        ws.close(1011, 'replay failed');
      });
    });
  }

  private async join(ws: WebSocket, feed: MatchFeed, since: number | null) {
    const room = this.rooms.get(feed.match.id)!;
    const fan: Fan = { ws, seq: since ?? 0, live: false, alive: true };
    room.add(fan);
    ws.on('close', () => room.delete(fan));
    ws.on('error', () => ws.terminate());
    ws.on('pong', () => (fan.alive = true));

    // First visit, or a seq we have never issued: send the whole scoreboard.
    if (since === null || since > feed.state.seq) {
      send(fan, { type: 'snapshot', match: feed.match, state: feed.state, recent: feed.recent(60) });
      fan.seq = feed.state.seq;
    } else {
      // Too old for memory: read the database. New balls can land during that query,
      // so look again until memory covers everything this fan has not seen.
      let missed = feed.recentSince(fan.seq);
      while (!missed) {
        for (const ball of await feed.since(fan.seq)) sendBall(fan, ball);
        if (ws.readyState !== ws.OPEN) return;
        missed = feed.recentSince(fan.seq);
      }
      for (const ball of missed) sendBall(fan, ball);
    }

    // No await between the last look at memory and this line, so no ball can slip through.
    fan.live = true;
    send(fan, { type: 'ready', seq: fan.seq });
  }

  private broadcast(matchId: string, ball: Ball) {
    const data = JSON.stringify(ball);
    for (const fan of this.rooms.get(matchId)!) {
      if (!fan.live) continue;
      if (fan.ws.bufferedAmount > MAX_BUFFERED_BYTES) fan.ws.terminate();
      else sendBall(fan, ball, data);
    }
  }

  private dropDeadFans() {
    for (const room of this.rooms.values()) {
      for (const fan of room) {
        if (!fan.alive) {
          fan.ws.terminate();
          continue;
        }
        fan.alive = false;
        fan.ws.ping();
      }
    }
  }
}

function send(fan: Fan, message: ServerMessage) {
  if (fan.ws.readyState === fan.ws.OPEN) fan.ws.send(JSON.stringify(message));
}

function sendBall(fan: Fan, ball: Ball, data = JSON.stringify(ball)) {
  if (ball.seq <= fan.seq) return;
  fan.seq = ball.seq;
  if (fan.ws.readyState === fan.ws.OPEN) fan.ws.send(data);
}
