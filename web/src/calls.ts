import { surname } from './scoring.ts';
import type { Ball, Innings } from './types.ts';

/**
 * What the commentator says about a ball: which recordings to play, in order. The voices are
 * recorded once (scripts/record-voices.ts) from the phrase books in voices/lines, so the voice
 * can only say what the ball itself says.
 */

/** How many ways there are to say each thing, in every language. */
export const WAYS = {
  dot: 2, one: 2, two: 2, three: 1, wide: 1, noball: 1, bye: 1, over: 2, innings: 1,
  four: 3, six: 3, bowled: 1, caught: 2, lbw: 1, runout: 1, stumped: 1,
} as const;
type Thing = keyof typeof WAYS;

/** Then comes who did it, or whom it happened to: one recording for every player. */
export const WHO = ['four', 'six', 'out'] as const;
export const named = (what: (typeof WHO)[number], player: string) => `${what}-${surname(player).toLowerCase()}`;

export interface Call {
  clips: string[];
  /** Worth interrupting anything for. */
  big: boolean;
}

const RUNS: Partial<Record<number, Thing>> = { 0: 'dot', 1: 'one', 2: 'two', 3: 'three' };

/** `inn` is the innings after the ball. */
export function callOf(ball: Ball, inn: Innings): Call {
  /** Takes turns, so that the same words do not come back at once. */
  const say = (thing: Thing) => `${thing}-${(ball.seq % WAYS[thing]) + 1}`;
  const clips: string[] = [];
  let big = true;
  if (ball.wicket) {
    clips.push(say(ball.wicket.kind), named('out', ball.wicket.player));
  } else if (ball.runsBat === 6 || ball.runsBat === 4) {
    const what = ball.runsBat === 6 ? 'six' : 'four';
    clips.push(say(what), named(what, ball.batter));
  } else {
    big = false;
    const thing = ball.extra === 'legbye' ? 'bye' : (ball.extra ?? RUNS[ball.runsBat]);
    if (thing) clips.push(say(thing));
  }
  if (inn.done) return { clips: [...clips, say('innings')], big: true };
  if (!big && ball.legal && ball.ball === 6) clips.push(say('over'));
  return { clips, big };
}
