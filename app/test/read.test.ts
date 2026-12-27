import { expect, it } from 'vitest';
import { applyBall, newLoop } from '@web/scoring.ts';
import type { Ball } from '@web/types.ts';
import { atTheCrease, bowling, feedReader, howOut, newsOf } from '@/live/read.ts';
import { MatchStore, type Board } from '@/live/store.ts';
import { info, nextBall, type Kind } from './play.ts';

const empty = new MatchStore({ matchId: 'demo', url: () => '', WebSocket }).getBoard();

function play(...kinds: Kind[]): Board {
  let state = newLoop(info, 1);
  const balls: Ball[] = [];
  for (const kind of kinds) {
    const next = nextBall(state, kind);
    state = next.state;
    balls.unshift(next.ball);
  }
  return { ...empty, match: info, state, balls };
}

function then(board: Board, kind: Kind): Board {
  const { ball } = nextBall(board.state!, kind);
  return { ...board, state: applyBall(info, board.state!, ball), balls: [ball, ...board.balls] };
}

it('makes one new row for an ordinary ball, and leaves all others as they are', () => {
  const read = feedReader();
  const board = play(1, 0, 4);
  const before = read(board);
  const after = read(then(board, 2));
  expect(after).toHaveLength(4);
  expect(after.slice(1).every((row, i) => row === before[i])).toBe(true);
});

it('redraws only the ball that a line of commentary is about', () => {
  const read = feedReader();
  const board = play(1, 0, 4);
  const before = read(board);
  const after = read({ ...board, lines: new Map([[2, 'Beaten outside off.']]) });
  expect(after.map((row, i) => row === before[i])).toEqual([true, false, true]);
  expect(after[1]!.text).toBe('Beaten outside off.');
});

it('marks the end of an over with the score', () => {
  const [last] = feedReader()(play(1, 1, 1, 1, 1, 6));
  expect(last).toMatchObject({ number: '0.6', end: { title: 'End of over 1', score: 'LIO 11/0' } });
});

it('names the two batters and the bowler', () => {
  const board = play(1, 4, 'W');
  expect(atTheCrease(0)(board)).toMatchObject({ name: 'LIO Player1', runs: 1, strike: false });
  expect(atTheCrease(1)(board)).toMatchObject({ name: 'LIO Player3', runs: 0, strike: true, rate: '0.0' });
  expect(bowling(board)).toMatchObject({ name: 'TIG Player11', overs: '0.3', runs: 5, wickets: 1, economy: '10.00' });
  expect(howOut(board.state!.innings[0]!.batters[1]!.out)).toBe('b TIG Player11');
});

it('has news for a screen reader only when it matters', () => {
  expect(newsOf(play(1).balls[0]!)).toBeNull();
  expect(newsOf(play(6).balls[0]!)).toMatch(/^Six!.* 6 for 0 after 0.1 overs\.$/);
  expect(newsOf(play(0, 0, 0, 0, 0, 0).balls[0]!)).toBe('End of over 1. 0 for 0 after 1.0 overs.');
});
