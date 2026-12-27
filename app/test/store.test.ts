import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isOld, MatchStore, remember, shallow, statusText, type SavedMatch } from '@/live/store.ts';
import type { Phase } from '@web/types.ts';
import { FakeServer, info } from './play.ts';

const url = (matchId: string, since: number | null) => `ws://test/ws?matchId=${matchId}${since === null ? '' : `&since=${since}`}`;

let server: FakeServer;
beforeEach(() => {
  vi.useFakeTimers();
  server = new FakeServer();
});
afterEach(() => void vi.useRealTimers());

const open = (saved: SavedMatch | null = null) => new MatchStore({ matchId: 'demo', url, WebSocket: server.WebSocket, saved });

const copyOf = (from: FakeServer): SavedMatch => ({ match: info, state: from.state, play: null, balls: from.balls.toReversed(), lines: new Map(), summary: null, lastResult: null });

it('shows the saved scoreboard until the live one is there', () => {
  server.bowl(1, 4);
  const store = open(copyOf(server));
  expect(store.getBoard()).toMatchObject({ saved: true, state: { seq: 2 } });
  expect(isOld(store.getBoard())).toBe(true);

  store.setAwake(true);
  expect(statusText(store.getBoard())).toBe('Connecting');
  server.bowl(6);
  server.welcome();
  expect(store.getBoard()).toMatchObject({ saved: false, linked: true, state: { seq: 3 } });
  expect(isOld(store.getBoard())).toBe(false);
  expect(statusText(store.getBoard())).toBe('Live');
});

it('shows the score of this moment while the connection still opens', async () => {
  server.bowl(1, 4);
  const saved = copyOf(server);
  server.bowl(6, 6);
  let answer: (now: SavedMatch) => void = () => {};
  const quick = vi.fn(() => new Promise<SavedMatch>((resolve) => (answer = resolve)));
  const store = new MatchStore({ matchId: 'demo', url, WebSocket: server.WebSocket, saved, quick });
  store.setAwake(true);
  expect(store.getBoard()).toMatchObject({ saved: true, state: { seq: 2 } });
  answer(copyOf(server));
  await vi.advanceTimersByTimeAsync(0);
  expect(store.getBoard()).toMatchObject({ saved: false, linked: false, state: { seq: 4 } });
  expect(isOld(store.getBoard())).toBe(false);
  expect(server.last.url).not.toContain('since'); // it still needs all that a snapshot brings

  server.bowl(1);
  server.welcome();
  expect(store.getBoard()).toMatchObject({ linked: true, state: { seq: 5 } });

  // An answer that is late, or for another match, changes nothing.
  store.watch('other');
  const late = answer;
  store.watch('demo');
  server.welcome();
  late(copyOf(server));
  await vi.advanceTimersByTimeAsync(0);
  expect(store.getBoard()).toMatchObject({ linked: true, state: { seq: 5 } });
  expect(quick).toHaveBeenCalledTimes(3);
});

it('has no connection and no timers in the background, and catches up in one step', () => {
  const store = open();
  store.setAwake(true);
  server.bowl(1);
  server.welcome();

  store.setAwake(false);
  expect(server.open).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);

  server.bowl(1, 2, 4, 'W');
  store.setAwake(true);
  expect(server.last.url).toContain('since=1');
  let drawn = 0;
  store.subscribe(() => drawn++);
  server.welcome();
  expect(drawn).toBe(1);
  expect(store.getBoard()).toMatchObject({ state: { seq: 5 }, caughtUp: { count: 4 }, linked: true });
});

it('does not try while the phone is offline, and tries at once when it is back', () => {
  const store = open();
  store.setAwake(true);
  server.welcome();
  store.setOnline(false);
  expect(statusText(store.getBoard())).toBe('Offline');
  expect(isOld(store.getBoard())).toBe(true);
  vi.advanceTimersByTime(120_000);
  expect(server.sockets).toHaveLength(1);

  store.setOnline(true);
  expect(server.sockets).toHaveLength(2);
  expect(statusText(store.getBoard())).toBe('Reconnecting');
  server.welcome();
  expect(statusText(store.getBoard())).toBe('Live');
});

it('says so when the server goes away, and comes back by itself', () => {
  const store = open();
  store.setAwake(true);
  server.welcome();
  server.last.break();
  expect(statusText(store.getBoard())).toBe('Reconnecting');
  expect(isOld(store.getBoard())).toBe(false); // a hiccup is not worth a warning
  for (let tries = 0; tries < 3; tries++) {
    vi.advanceTimersByTime(8000);
    server.last.break();
  }
  expect(isOld(store.getBoard())).toBe(true);
  vi.advanceTimersByTime(8000);
  server.welcome();
  expect(isOld(store.getBoard())).toBe(false);
});

it('goes to another match, and leaves everything of the last one behind', () => {
  const store = open();
  store.setAwake(true);
  server.bowl(1, 4);
  server.welcome();
  const old = server.last;
  let drawn = 0;
  store.subscribe(() => drawn++);

  store.watch('other');
  expect(server.open).toHaveLength(1);
  expect(server.last.url).toBe('ws://test/ws?matchId=other');
  expect(store.getBoard()).toMatchObject({ id: 'other', match: null, state: null, balls: [], linked: false });
  expect(drawn).toBe(1);
  old.send({ type: 'ready', seq: 2 }); // still in the wire
  expect(store.getBoard().linked).toBe(false);
  server.welcome();
  expect(store.getBoard()).toMatchObject({ id: 'other', linked: true });

  store.setAwake(false);
  store.watch('demo', copyOf(server)); // in the background nothing connects
  expect(server.open).toHaveLength(0);
  expect(store.getBoard()).toMatchObject({ id: 'demo', saved: true, state: { seq: 2 } });
});

it('says how the match is doing', () => {
  const store = open();
  store.setAwake(true);
  const status = (phase: Phase) => server.last.send({ type: 'status', matchId: 'demo', phase, startsAt: null, note: '', repeats: false });
  status('upcoming');
  server.welcome();
  expect(statusText(store.getBoard())).toBe('Soon');
  status('live');
  expect(statusText(store.getBoard())).toBe('Live');
  status('paused');
  expect(statusText(store.getBoard())).toBe('Paused');
});

it('remembers an answer for as long as it says the same', () => {
  const pick = remember(({ a }: { a: number; b: number }) => ({ a }), shallow);
  const first = pick({ a: 1, b: 1 });
  expect(pick({ a: 1, b: 2 })).toBe(first);
  expect(pick({ a: 2, b: 2 })).toEqual({ a: 2 });
});
