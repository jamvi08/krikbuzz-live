import { beforeEach, expect, it, vi } from 'vitest';
import type { Five, MyFive } from '@web/fives.ts';
import { newLoop } from '@web/scoring.ts';
import type { MatchState } from '@web/types.ts';
import type { User } from '@/account/session.ts';
import { MatchStore, type Board } from '@/live/store.ts';
import { duel, Fives, lead, leaders, member, pointsNow } from '@/predict/fives.ts';
import { info, nextBall, type Kind } from './play.ts';

const asha: User = { id: '1', email: 'a@example.com', name: 'Asha', role: 'fan' };
const empty = new MatchStore({ matchId: 'demo', url: () => '', WebSocket }).getBoard();
const mine: Five = { players: ['LIO Player1', 'LIO Player2', 'LIO Player3', 'TIG Player11', 'TIG Player10'], captain: 'LIO Player1', vice: 'TIG Player11' };
const rival: Five = { players: ['LIO Player4', 'LIO Player5', 'LIO Player6', 'TIG Player1', 'TIG Player2'], captain: 'LIO Player4', vice: 'TIG Player1' };
const five = (over: number, more: Partial<MyFive> = {}): MyFive => ({ ...mine, loop: 1, innings: 1, over, rival, points: 0, rivalPoints: 0, base: null, rank: 0, of: 0, ...more });

let known: MyFive[];
let asked: string[];
let refuse: Error | null;
let fives: Fives;
let board: Board;
const request = async (method: string, path: string, body?: unknown) => {
  asked.push(`${method} ${path}`);
  if (refuse) throw refuse;
  if (path.endsWith('form')) return { matches: 2, points: { 'LIO Player2': 40 } };
  if (method === 'GET') return { fives: structuredClone(known) };
  return { five: { ...five(3), ...(body as Five) } };
};
const settled = () => new Promise((resolve) => setTimeout(resolve));
const show = (state: MatchState, more: Partial<Board> = {}) => {
  board = { ...empty, id: 'demo', match: info, state, linked: true, ...more };
  fives.follow(board, asha);
};
const bowl = (...kinds: Kind[]) => {
  for (const kind of kinds) {
    const { ball, state } = nextBall(board.state!, kind);
    show(state, { balls: [ball, ...board.balls] });
  }
};
beforeEach(() => {
  known = [];
  asked = [];
  refuse = null;
  fives = new Fives({ path: (id, what) => `/${id}/${what}`, request: request as never });
});

it('counts from the first ball of the first over on, without asking the server', async () => {
  known = [five(2)];
  show(newLoop(info, 1));
  await settled();
  bowl(4, 0, 0, 0, 0, 0);
  await settled();
  expect(pointsNow(fives.getView().mine, board)).toBeNull(); // the four came too early
  expect(duel(fives.getView().mine![0]!, 'now', board.state!).line).toBe('Locked in. Your five starts with over 2, with the next ball.');
  const before = asked.length;

  bowl(6); // by Player2, who has the strike in the second over
  const [now] = fives.getView().mine!;
  expect(now!.base).not.toBeNull();
  const points = pointsNow(fives.getView().mine, board)!;
  expect(points).toBeGreaterThan(5);
  expect(fives.getView().latest).toMatchObject([{ player: 'LIO Player2', points, why: 'six' }]);
  expect(duel(now!, 'now', board.state!)).toMatchObject({ mine: String(points), rival: '0', share: 0.92, line: `You lead by ${points}` });
  expect(member(now!, now!, 'LIO Player2', board, {})).toEqual({ small: 'LIO, Batting, 6 (1)', busy: true, points: String(points) });
  expect(asked).toHaveLength(before);

  bowl('wd');
  expect(fives.getView().latest).toEqual([]);
  expect(fives.getView().gains).toHaveLength(1);
});

it('asks the server when it was away as the five began, and after an over only while somebody looks', async () => {
  known = [five(2)];
  show(newLoop(info, 1));
  await settled();
  let { state } = board;
  for (const kind of [1, 1, 1, 1, 1, 1, 1, 1] as Kind[]) state = nextBall(state!, kind).state;
  known = [five(2, { base: {}, rank: 1, of: 1 })];
  const before = asked.length;
  show(state!);
  await settled();
  expect(asked.length).toBeGreaterThan(before);
  expect(fives.getView().mine![0]!.base).toEqual({});

  asked = [];
  bowl(0, 0, 0, 0);
  expect(asked).toEqual([]);
  fives.watch(true);
  await settled();
  expect(asked).toEqual(['GET /demo/five', 'GET /demo/form']);
  bowl(0, 0, 0, 0, 0, 0);
  expect(asked).toHaveLength(3);
  expect(fives.getView().form!.matches).toBe(2);
});

it('forgets everything about the last fan and the last match', async () => {
  known = [five(2)];
  show(newLoop(info, 1));
  await settled();
  expect(fives.getView().mine).toHaveLength(1);
  fives.follow(board, null);
  expect(fives.getView().mine).toBeNull();
  show(board.state!);
  await settled();
  expect(fives.getView().mine).toHaveLength(1);
  known = [];
  show(board.state!, { id: 'other' });
  expect(fives.getView().mine).toBeNull();
  await settled();
  expect(asked.at(-1)).toBe('GET /other/five');
});

it('saves a five, and asks again when it was refused', async () => {
  show(newLoop(info, 1));
  await settled();
  await fives.save(mine);
  expect(fives.getView().mine).toMatchObject([{ over: 3, captain: 'LIO Player1' }]);
  refuse = new Error('You already have a five for this match.');
  asked = [];
  await expect(fives.save(mine)).rejects.toThrow('already');
  expect(asked).toEqual(['POST /demo/five', 'GET /demo/five']);
  await settled();
  expect(fives.getView()).toMatchObject({ failed: true, mine: [{ over: 3 }] }); // what we know stays
});

it('says how it ended', () => {
  const state = newLoop(info, 2);
  const said = (points: number, rivalPoints: number, of = 3) => duel(five(2, { points, rivalPoints, rank: 2, of }), 'done', state);
  expect(said(50, 38.5)).toMatchObject({ line: 'You beat Krikbot by 11.5', place: '2nd of 3 fans', won: true });
  expect(said(10, 38)).toMatchObject({ line: 'Krikbot wins by 28', won: false });
  expect(said(10, 10, 1)).toMatchObject({ line: 'A tie with Krikbot', place: 'You were the only fan with a five.', share: 0.5 });
});

it('lets those lead who can do most, until the fan chooses', () => {
  show(newLoop(info, 1));
  const form = { matches: 2, points: { 'LIO Player2': 40, 'TIG Player10': 30 } };
  expect(leaders(mine.players, {}, board, form)).toEqual({ captain: 'LIO Player2', vice: 'TIG Player10' });
  expect(leaders(mine.players, { captain: 'TIG Player10' }, board, form)).toEqual({ captain: 'TIG Player10', vice: 'LIO Player2' });
  const two = { captain: 'A', vice: 'B' };
  expect(lead('captain', 'B', two)).toEqual({ captain: 'B', vice: 'A' });
  expect(lead('vice', 'A', two)).toEqual({ captain: 'B', vice: 'A' });
  expect(lead('vice', 'C', two)).toEqual({ captain: 'A', vice: 'C' });
});
