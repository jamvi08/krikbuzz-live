import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Ball, MatchInfo, MatchState } from '../src/types.ts';

export interface Step {
  match: MatchInfo;
  ball: Ball;
  /** The Go server's scoreboard: after every ball of 10 matches, then at the end of each innings. */
  state?: MatchState;
}

/** Plays 200 matches with the Go simulator, or 200 small ones that are scored by hand. */
export async function* playInGo(...how: 'hand'[]): AsyncGenerator<Step> {
  const go = spawn('go', ['run', './cmd/parity', ...how], { cwd: 'backend', stdio: ['ignore', 'pipe', 'inherit'] });
  const exit = new Promise((resolve) => go.on('close', resolve));
  try {
    let match: MatchInfo | undefined;
    for await (const line of createInterface({ input: go.stdout })) {
      if (match) yield { match, ...(JSON.parse(line) as Omit<Step, 'match'>) };
      else match = JSON.parse(line) as MatchInfo;
    }
    if ((await exit) !== 0) throw new Error('the Go simulator failed');
  } finally {
    go.kill();
  }
}
