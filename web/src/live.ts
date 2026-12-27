import { applyBall } from './scoring.ts';
import type { Ball, ChatMessage, CommentaryLine, FiveTable, InningsSummary, MatchInfo, MatchState, MatchStatus, ServerMessage, Standing } from './types.ts';

export interface LiveView {
  /** Of the connection. How the match itself is doing is in `play`. */
  status: 'connecting' | 'live' | 'reconnecting';
  match: MatchInfo | null;
  state: MatchState | null;
  /** Null until the server has sent it. */
  play: MatchStatus | null;
  /** Newest first. */
  balls: Ball[];
  /** The commentary, by the seq of its ball. A line arrives after its ball, and may be missing. */
  lines: ReadonlyMap<number, string>;
  /** Of the last innings that ended. */
  summary: InningsSummary | null;
  /** Set after a reconnect that had to replay balls. */
  caughtUp: { count: number; at: number } | null;
  /** How the last finished match went. The next one starts within seconds. */
  lastResult: { loop: number; text: string } | null;
  /** The top ten. Null until the server has sent it. */
  leaderboard: Standing[] | null;
  /** Of My Five. Null until the server has sent it. */
  fives: FiveTable | null;
  /** Oldest first. Null until the server has sent the conversation. */
  chat: ChatMessage[] | null;
  /** Failed attempts in a row. */
  failures: number;
}

export interface LiveOptions {
  url: (since: number | null) => string;
  WebSocket?: typeof WebSocket;
  /** The server says something every few seconds, even when nothing is played, so silence this long means the connection is dead. */
  staleMs?: number;
  backoffMs?: number;
}

const KEEP_BALLS = 150;
const KEEP_LINES = 250;
const KEEP_CHAT = 200;
const MAX_BACKOFF_MS = 8000;

/**
 * Keeps one match live. It remembers the last seq it applied; on any drop it
 * reconnects with that number and the server replays what was missed.
 */
export class LiveMatch {
  private view: LiveView = {
    status: 'connecting',
    match: null,
    state: null,
    play: null,
    balls: [],
    lines: new Map(),
    summary: null,
    caughtUp: null,
    lastResult: null,
    leaderboard: null,
    fives: null,
    chat: null,
    failures: 0,
  };
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  /** Balls replayed on this connection; null once it is live. */
  private replayed: number | null = 0;
  private needSnapshot = false;
  private stopped = true;

  constructor(private opts: LiveOptions) {}

  getView = () => this.view;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.drop();
  }

  /** Skip the wait, for example when the phone says the network is back. */
  retryNow = () => {
    if (this.stopped || this.view.status === 'live') return;
    this.connect();
  };

  private connect() {
    clearTimeout(this.retry);
    this.drop();
    this.replayed = 0;
    const since = this.needSnapshot ? null : (this.view.state?.seq ?? null);
    const Socket = this.opts.WebSocket ?? WebSocket;
    const ws = new Socket(this.opts.url(since));
    this.ws = ws;
    ws.onmessage = (event) => {
      this.watch();
      this.receive(JSON.parse(event.data as string) as ServerMessage);
    };
    ws.onclose = () => this.lost();
    this.watch();
  }

  /** Let go of the socket without waiting for it: closing a dead one can hang for minutes. */
  private drop() {
    clearTimeout(this.watchdog);
    if (!this.ws) return;
    this.ws.onmessage = this.ws.onclose = null;
    this.ws.close();
    this.ws = null;
  }

  private watch() {
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.lost(), this.opts.staleMs ?? 10_000);
  }

  private lost() {
    this.drop();
    const failures = this.view.failures + 1;
    this.update({ status: this.view.state ? 'reconnecting' : 'connecting', failures });
    // Random spread so that a server restart does not bring every phone back in the same instant.
    const wait = Math.min(MAX_BACKOFF_MS, (this.opts.backoffMs ?? 500) * 2 ** (failures - 1));
    this.retry = setTimeout(() => this.connect(), wait * (0.5 + Math.random() / 2));
  }

  private receive(message: ServerMessage) {
    switch (message.type) {
      case 'snapshot':
        this.needSnapshot = false;
        this.learn({ match: message.match, state: message.state, balls: message.recent.toReversed() });
        break;
      case 'status': {
        const { phase, startsAt, note, repeats } = message;
        this.learn({ play: { phase, startsAt, note, repeats } });
        break;
      }
      case 'ready':
        this.update({
          status: 'live',
          failures: 0,
          caughtUp: this.replayed ? { count: this.replayed, at: Date.now() } : this.view.caughtUp,
        });
        this.replayed = null;
        break;
      case 'leaderboard':
        this.update({ leaderboard: message.leaderboard });
        break;
      case 'fives': {
        const { loop, count, top, last } = message;
        this.update({ fives: { loop, count, top, last } });
        break;
      }
      case 'commentary-history':
        this.receiveStories(message.lines, message.summaries);
        break;
      case 'commentary':
        this.receiveStories([message], []);
        break;
      case 'summary':
        this.receiveStories([], [message]);
        break;
      case 'chat-history':
        this.receiveHistory(message.messages);
        break;
      case 'chat':
        this.hear(message);
        break;
      case 'ball':
        this.receiveBall(message);
        break;
    }
  }

  private receiveStories(lines: CommentaryLine[], summaries: InningsSummary[]) {
    const all = [...this.view.lines, ...lines.map((line) => [line.seq, line.text] as const)];
    this.update({
      lines: new Map(all.slice(-KEEP_LINES)),
      summary: summaries.reduce((last, next) => (last && last.seq > next.seq ? last : next), this.view.summary),
    });
  }

  /** After a reconnect, keeps the older messages we have if the new ones join up with them. */
  private receiveHistory(messages: ChatMessage[]) {
    const known = this.view.chat ?? [];
    const joins = known.findIndex((m) => m.id === messages[0]?.id);
    this.update({ chat: joins < 0 ? messages : [...known.slice(0, joins), ...messages] });
  }

  /** Adds a message in its place. Our own can come twice: as the answer to sending it, and live. */
  hear = (message: ChatMessage) => {
    const chat = this.view.chat ?? [];
    if (chat.some((m) => m.id === message.id)) return;
    this.update({ chat: [...chat, message].sort((a, b) => a.id - b.id).slice(-KEEP_CHAT) });
  };

  private receiveBall(ball: Ball) {
    const { match, state, balls } = this.view;
    if (!match || !state || ball.seq <= state.seq) return;
    if (ball.seq !== state.seq + 1) {
      // Away for longer than the server replays: take a fresh scoreboard instead of guessing.
      this.needSnapshot = true;
      this.connect();
      return;
    }
    const after = applyBall(match, state, ball);
    const next = {
      state: after,
      balls: [ball, ...balls].slice(0, KEEP_BALLS),
      lastResult: after.result ? { loop: after.loop, text: after.result } : this.view.lastResult,
    };
    if (this.replayed !== null) this.replayed++;
    this.learn(next);
  }

  /** Holds the redraw until the whole replay is in. */
  private learn(patch: Partial<LiveView>) {
    if (this.replayed === null) this.update(patch);
    else this.view = { ...this.view, ...patch };
  }

  private update(patch: Partial<LiveView>) {
    this.view = { ...this.view, ...patch };
    for (const listener of this.listeners) listener();
  }
}
