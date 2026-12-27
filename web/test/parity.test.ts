import { expect, it } from 'vitest';
import { applyBall, newLoop, runRate } from '../src/scoring.ts';
import type { MatchState } from '../src/types.ts';
import { playInGo } from './matches.ts';

it.each([['played by the computer', []], ['scored by hand', ['hand']]] as const)('the browser and the Go server give the same scoreboard for 200 matches %s', async (_, how) => {
  let state: MatchState | undefined;
  let balls = 0;
  let compared = 0;
  for await (const step of playInGo(...how)) {
    state = applyBall(step.match, state ?? newLoop(step.match, 1), step.ball);
    balls++;
    if (step.state) {
      expect(state, `after seq ${step.ball.seq}`).toStrictEqual(step.state);
      compared++;
    }
  }
  expect(state).toMatchObject({ loop: 200, seq: balls, result: expect.any(String) });
  expect(compared).toBeGreaterThan(how.length ? 500 : 2000);
}, 60_000);

it('run rate divides by balls, not by the decimal overs figure', () => {
  expect(runRate(10, 9)).toBe(6.67); // 1.3 overs is one and a half overs of cricket
  expect(runRate(0, 0)).toBe(0);
});
