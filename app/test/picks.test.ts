import { beforeEach, expect, it, vi } from 'vitest';
import { nextOver, overName, whenItStarts, type Prediction } from '@web/predictions.ts';
import { newLoop } from '@web/scoring.ts';
import type { MatchState, MatchStatus } from '@web/types.ts';
import type { User } from '@/account/session.ts';
import { MatchStore, type Board } from '@/live/store.ts';
import { outcome, Picks, whichInnings, type Mine } from '@/predict/picks.ts';
import { info, nextBall, type Kind } from './play.ts';

const asha: User = { id: '1', email: 'a@example.com', name: 'Asha', role: 'fan' };
const empty = new MatchStore({ matchId: 'demo', url: () => '', WebSocket }).getBoard();
const play = (state: MatchState, ...kinds: Kind[]) => kinds.reduce((before, kind) => nextBall(before, kind).state, state);
const board = (state: MatchState): Board => ({ ...empty, match: info, state, linked: true });
const pick = (over: number, points: number | null = null): Prediction => ({ loop: 1, innings: 1, over, bucket: '6-10', runs: points === null ? null : 8, points });
const OVER: Kind[] = [1, 1, 1, 1, 1, 1];

let answer: Mine;
const request = vi.fn(async () => structuredClone(answer));
const tell = vi.fn();
let picks: Picks;
beforeEach(() => {
  vi.clearAllMocks();
  answer = { predictions: [], standing: null };
  picks = new Picks({ path: (id) => `/${id}/picks`, request: request as never, tell });
});
const settled = () => new Promise((resolve) => setTimeout(resolve));

it('offers the next over that nobody has bowled a ball of', () => {
  const start = newLoop(info, 1);
  const first = play(start, 1);
  expect(nextOver(info, first)).toEqual({ loop: 1, innings: 1, over: 2 });
  expect(whenItStarts(first, nextOver(info, first)!)).toBe('when over 2 starts, in 5 balls.');
  const ended = play(start, ...OVER);
  expect(whenItStarts(ended, nextOver(info, ended)!)).toBe('when over 2 starts, with the next ball.');

  const innings = play(start, ...Array<Kind[]>(20).fill(OVER).flat());
  expect(overName(nextOver(info, innings)!, innings)).toBe('over 1 of the second innings');
  const match = play(innings, ...Array<Kind>(20 * 6).fill(0));
  expect(match.result).toMatch(/won by/);
  expect(overName(nextOver(info, match)!, match)).toBe('over 1 of the next match');

  // Not every match starts again.
  const once: MatchStatus = { phase: 'live', startsAt: null, note: '', repeats: false };
  expect(nextOver(info, first, once)).toEqual({ loop: 1, innings: 1, over: 2 });
  expect(nextOver(info, match, once)).toBeNull();
  expect(nextOver(info, first, { ...once, phase: 'finished' })).toBeNull(); // ended early
});

it('says how a pick is doing', () => {
  const state = play(newLoop(info, 1), ...OVER, 4);
  expect(outcome(pick(2), state)).toEqual({ runs: '4', points: 'In play' });
  expect(outcome(pick(3), state)).toEqual({ runs: '', points: 'Waiting' });
  expect(outcome(pick(1, 10), state)).toEqual({ runs: '8', points: '10' });
  expect(whichInnings(pick(1), state)).toBeUndefined();
  expect(whichInnings({ ...pick(1), loop: 0 }, state)).toBe('First innings, earlier match');
});

it('asks only when an over ends and there is something to learn, and tells the result', async () => {
  let state = play(newLoop(info, 1), 1);
  answer = { predictions: [pick(2)], standing: null };
  picks.follow(board(state), asha);
  await settled();
  expect(request).toHaveBeenCalledTimes(1);

  state = play(state, 1, 1, 1, 1);
  picks.follow(board(state), asha);
  expect(request).toHaveBeenCalledTimes(1); // the over goes on

  answer = { predictions: [pick(2, 10)], standing: null };
  state = play(state, 1);
  picks.follow(board(state), asha);
  await settled();
  expect(request).toHaveBeenCalledTimes(2);
  expect(tell).toHaveBeenCalledWith('Over 2 brought 8 runs. You scored 10 points.');

  picks.follow(board(play(state, ...OVER)), asha);
  await settled();
  expect(request).toHaveBeenCalledTimes(2); // nothing is open any more
});

it('forgets everything when somebody else signs in', async () => {
  answer = { predictions: [pick(2)], standing: null };
  picks.follow(board(play(newLoop(info, 1), 1)), asha);
  await settled();
  expect(picks.getView().mine?.predictions).toHaveLength(1);
  picks.follow(board(play(newLoop(info, 1), 1)), null);
  expect(picks.getView().mine).toBeNull();
});

it('keeps the picks of one match out of another', async () => {
  const state = play(newLoop(info, 1), 1);
  answer = { predictions: [pick(2)], standing: null };
  picks.follow(board(state), asha);
  await settled();
  expect(request).toHaveBeenLastCalledWith('GET', '/demo/picks');
  expect(picks.getView().mine?.predictions).toHaveLength(1);

  answer = { predictions: [], standing: null };
  const other = { ...board(state), id: 'other' };
  void picks.reload(); // still on its way when they leave
  picks.follow({ ...other, linked: false }, asha);
  await settled();
  expect(picks.getView().mine).toBeNull();
  picks.follow(other, asha);
  await settled();
  expect(request).toHaveBeenLastCalledWith('GET', '/other/picks');
  expect(tell).not.toHaveBeenCalled();
});
