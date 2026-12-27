import { applyBall, currentInnings, newLoop, readyForNextBall, teamById } from '@web/scoring.ts';
import type { Ball, MatchInfo, MatchState, ServerMessage, Team } from '@web/types.ts';

/** A small match to test with, and a server that only exists in memory. */

const team = (id: string, name: string, short: string): Team => ({
  id,
  name,
  short,
  players: Array.from({ length: 11 }, (_, i) => ({ name: `${short} Player${i + 1}`, role: i < 6 ? 'bat' : 'bowl' })),
});

export const info: MatchInfo = { id: 'demo', title: 'Lions v Tigers', venue: 'Test Ground', overs: 20, teams: [team('a', 'Lions', 'LIO'), team('b', 'Tigers', 'TIG')] };

export type Kind = number | 'W' | 'wd';

/** The next ball of the match, with this result. */
export function nextBall(before: MatchState, kind: Kind): { ball: Ball; state: MatchState } {
  const ready = readyForNextBall(info, before);
  const inn = currentInnings(ready);
  const runsBat = typeof kind === 'number' ? kind : 0;
  const extras = kind === 'wd' ? 1 : 0;
  const legal = kind !== 'wd';
  const over = Math.floor(inn.balls / 6) + 1;
  const balls = inn.balls + (legal ? 1 : 0);
  const ball: Ball = {
    type: 'ball',
    matchId: 'demo',
    seq: ready.seq + 1,
    loop: ready.loop,
    innings: inn.number,
    over,
    ball: (inn.balls % 6) + 1,
    batter: inn.striker!,
    nonStriker: inn.nonStriker!,
    bowler: teamById(info, inn.bowling).players[over % 2 ? 10 : 9]!.name,
    runsBat,
    extras,
    extra: kind === 'wd' ? 'wide' : null,
    runs: runsBat + extras,
    legal,
    wicket: kind === 'W' ? { kind: 'bowled', player: inn.striker!, fielder: null } : null,
    shot: 'drive',
    zone: 'cover',
    length: 'good',
    speed: 130,
    score: { runs: inn.runs + runsBat + extras, wickets: inn.wickets + (kind === 'W' ? 1 : 0), overs: `${Math.floor(balls / 6)}.${balls % 6}` },
    ts: new Date(Date.UTC(2026, 0, 1, 11, 31, ready.seq)).toISOString(),
  };
  return { ball, state: applyBall(info, ready, ball) };
}

export class FakeServer {
  state = newLoop(info, 1);
  balls: Ball[] = [];
  sockets: FakeSocket[] = [];
  /** Give this to the app in place of WebSocket. */
  readonly WebSocket: typeof WebSocket;

  constructor() {
    const server = this;
    this.WebSocket = class extends FakeSocket {
      constructor(url: string) {
        super(url);
        server.sockets.push(this);
      }
    } as unknown as typeof WebSocket;
  }

  get open() {
    return this.sockets.filter(({ closed }) => !closed);
  }

  get last() {
    return this.sockets.at(-1)!;
  }

  bowl(...kinds: Kind[]) {
    for (const kind of kinds) {
      const { ball, state } = nextBall(this.state, kind);
      this.state = state;
      this.balls.push(ball);
      for (const socket of this.open) if (socket.joined) socket.send(ball);
    }
  }

  /** What the real server says to somebody who has just connected. */
  welcome(socket = this.last) {
    const since = new URL(socket.url).searchParams.get('since');
    if (since === null) socket.send({ type: 'snapshot', match: info, state: structuredClone(this.state), recent: this.balls.slice(-30) });
    else for (const ball of this.balls) if (ball.seq > Number(since)) socket.send(ball);
    socket.send({ type: 'ready', seq: this.state.seq });
    socket.joined = true;
  }
}

export class FakeSocket extends EventTarget {
  closed = false;
  joined = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(readonly url: string) {
    super();
  }

  close() {
    this.closed = true;
  }

  send(message: ServerMessage) {
    const event = new MessageEvent('message', { data: JSON.stringify(message) });
    this.dispatchEvent(event);
    this.onmessage?.(event);
  }

  break() {
    this.closed = true;
    this.onclose?.();
  }
}
