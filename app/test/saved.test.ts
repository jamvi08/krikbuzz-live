import { beforeEach, expect, it } from 'vitest';
import { newLoop } from '@web/scoring.ts';
import { keeper, loadMatch, saveMatch } from '@/live/saved.ts';
import { MatchStore, type Board } from '@/live/store.ts';
import { info, nextBall } from './play.ts';

let kept: Map<string, string>;
let writes: number;
const drawer = { getString: (key: string) => kept.get(key), set: (key: string, value: string) => void (writes++, kept.set(key, value)) };
beforeEach(() => {
  kept = new Map();
  writes = 0;
});

const empty = new MatchStore({ matchId: 'demo', url: () => '', WebSocket }).getBoard();
const boards: Board[] = [];
let state = newLoop(info, 1);
for (let i = 0; i < 100; i++) {
  const next = nextBall(state, 1);
  state = next.state;
  boards.push({ ...empty, match: info, state, balls: [next.ball, ...(boards.at(-1)?.balls ?? [])], lines: new Map([[next.ball.seq, 'A single.']]) });
}

it('gives back what was saved, with the last 60 balls and their commentary', () => {
  saveMatch(drawer, boards[99]!);
  const saved = loadMatch(drawer, 'demo')!;
  expect(saved.state).toEqual(boards[99]!.state);
  expect(saved.balls).toHaveLength(60);
  expect(saved.lines.get(100)).toBe('A single.');
  expect(loadMatch(drawer, 'another')).toBeNull();
});

it('has nothing to show on the first visit, or when the copy is damaged', () => {
  expect(loadMatch(drawer, 'demo')).toBeNull();
  kept.set('scorecard.1', '{"match":');
  expect(loadMatch(drawer, 'demo')).toBeNull();
});

it('writes at most every ten seconds, and always when the fan leaves', () => {
  let time = 0;
  const copy = keeper(drawer, () => time);
  for (const board of boards.slice(0, 9)) {
    copy.changed(board);
    time += 2500;
  }
  expect(writes).toBe(2);
  copy.leaving(boards[9]!);
  copy.leaving(boards[9]!); // nothing new
  expect(writes).toBe(3);
  copy.leaving({ ...boards[20]!, saved: true }); // the copy itself
  expect(writes).toBe(3);
});
