import { expect, it } from 'vitest';
import { applyBall, newLoop, runRate } from '../src/scoring.ts';
import type { MatchState } from '../src/types.ts';
import { playInGo } from './matches.ts';

it('the browser and the Go server give the same scoreboard for 200 matches', async () => {
  let state: MatchState | undefined;
  let balls = 0;
  let compared = 0;
  for await (const step of playInGo()) {
    state = applyBall(step.match, state ?? newLoop(step.match, 1), step.ball);
    balls++;
    if (step.state) {
      expect(state, `after seq ${step.ball.seq}`).toStrictEqual(step.state);
      compared++;
    }
  }
  expect(state).toMatchObject({ loop: 200, seq: balls, result: expect.any(String) });
  expect(compared).toBeGreaterThan(2000);
}, 60_000);

it('run rate divides by balls, not by the decimal overs figure', () => {
  expect(runRate(10, 9)).toBe(6.67); // 1.3 overs is one and a half overs of cricket
  expect(runRate(0, 0)).toBe(0);
});
