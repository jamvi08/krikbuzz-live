import { demoMatch } from '../server/demo-match.ts';
import { newLoop } from '../shared/scoring.ts';
import type { Ball } from '../shared/types.ts';

/** Small seeded generator so a failing simulation can be replayed exactly. */
export function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export const match = demoMatch;
export const start = () => newLoop(match, 1);

let seq = 0;
/** A dot ball from the opening pair unless told otherwise. */
export function ball(over: Partial<Ball> = {}): Ball {
  const b: Ball = {
    type: 'ball', matchId: 'demo', seq: ++seq, loop: 1, innings: 1, over: 1, ball: 1,
    batter: 'Ishaan Velkar', nonStriker: 'Rohan Naik', bowler: 'Harsha Mudigonda',
    runsBat: 0, extras: 0, extra: null, runs: 0, legal: true, wicket: null,
    shot: 'defended', zone: null, length: 'good length', speed: 135,
    score: { runs: 0, wickets: 0, overs: '0.0' }, ts: new Date(0).toISOString(),
    ...over,
  };
  b.runs = b.runsBat + b.extras;
  b.legal = b.extra !== 'wide' && b.extra !== 'noball';
  return b;
}
