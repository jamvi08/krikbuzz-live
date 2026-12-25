import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { applyBall, newLoop, runRate } from '../src/scoring.ts';
import type { Ball, MatchInfo, MatchState } from '../src/types.ts';

it('the browser and the Go server give the same scoreboard for 200 matches', async () => {
  const go = spawn('go', ['run', './cmd/parity'], { cwd: 'backend', stdio: ['ignore', 'pipe', 'inherit'] });
  const exit = new Promise((resolve) => go.on('close', resolve));

  let match: MatchInfo | null = null;
  let state: MatchState | null = null;
  let balls = 0;
  let compared = 0;
  for await (const line of createInterface({ input: go.stdout })) {
    if (!match) {
      match = JSON.parse(line) as MatchInfo;
      state = newLoop(match, 1);
      continue;
    }
    const step = JSON.parse(line) as { ball: Ball; state?: MatchState };
    state = applyBall(match, state!, step.ball);
    balls++;
    if (step.state) {
      expect(state, `after seq ${step.ball.seq}`).toStrictEqual(step.state);
      compared++;
    }
  }

  expect(await exit).toBe(0);
  expect(state).toMatchObject({ loop: 200, seq: balls, result: expect.any(String) });
  expect(compared).toBeGreaterThan(2000);
}, 60_000);

it('run rate divides by balls, not by the decimal overs figure', () => {
  expect(runRate(10, 9)).toBe(6.67); // 1.3 overs is one and a half overs of cricket
  expect(runRate(0, 0)).toBe(0);
});
