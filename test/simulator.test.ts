import { describe, expect, it } from 'vitest';
import { simulateBall } from '../server/simulator.ts';
import { applyBall, currentInnings } from '../shared/scoring.ts';
import type { Ball, Innings, MatchState } from '../shared/types.ts';
import { match, seeded, start } from './helpers.ts';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Plays whole matches and returns the balls and final state of each loop. */
function playLoops(loops: number, seed: number) {
  const rng = seeded(seed);
  const finished: { balls: Ball[]; state: MatchState }[] = [];
  let state = start();
  let balls: Ball[] = [];
  while (finished.length < loops) {
    const next = simulateBall(match, state, rng);
    state = next.state;
    balls.push(next.ball);
    if (state.result) {
      finished.push({ balls, state });
      balls = [];
    }
  }
  return finished;
}

const games = playLoops(200, 42);
const allBalls = games.flatMap((g) => g.balls);
const innings: { inn: Innings; balls: Ball[] }[] = games.flatMap((g) =>
  g.state.innings.map((inn) => ({ inn, balls: g.balls.filter((b) => b.innings === inn.number) })),
);

describe('200 simulated matches', () => {
  it('numbers every ball without a gap, across loops', () => {
    expect(allBalls.every((b, i) => b.seq === i + 1)).toBe(true);
    expect(games.map((g) => g.state.loop)).toEqual(games.map((_, i) => i + 1));
  });

  it('gives a scorecard that adds up three different ways', () => {
    for (const { inn, balls } of innings) {
      expect(inn.runs).toBe(sum(balls.map((b) => b.runs)));
      expect(inn.runs).toBe(sum(inn.batters.map((b) => b.runs)) + sum(Object.values(inn.extras)));
      expect(inn.runs).toBe(sum(inn.bowlers.map((b) => b.runs)) + inn.extras.bye + inn.extras.legbye);
      expect(inn.runs).toBe(sum(inn.overRuns));
      expect(inn.balls).toBe(balls.filter((b) => b.legal).length);
      expect(inn.balls).toBe(sum(inn.bowlers.map((b) => b.balls)));
      expect(inn.wickets).toBe(inn.batters.filter((b) => b.out).length);
    }
  });

  it('obeys over and bowling limits', () => {
    for (const { inn, balls } of innings) {
      const overs = Map.groupBy(balls, (b) => b.over);
      let previous = '';
      for (const [number, list] of overs) {
        const legal = list.filter((b) => b.legal).length;
        expect(legal === 6 || number === inn.over.number).toBe(true);
        expect(legal).toBeLessThanOrEqual(6);
        expect(new Set(list.map((b) => b.bowler)).size).toBe(1);
        expect(list[0]!.bowler).not.toBe(previous);
        previous = list[0]!.bowler;
      }
      expect(Math.max(...inn.bowlers.map((b) => b.balls))).toBeLessThanOrEqual(24);
    }
  });

  it('only ends an innings for a real reason, and names the right winner', () => {
    for (const { state } of games) {
      const [first, second] = state.innings as [Innings, Innings];
      expect(first.wickets === 10 || first.balls === 120).toBe(true);
      expect(second.target).toBe(first.runs + 1);
      if (second.runs > first.runs) expect(state.result).toMatch(/won by \d+ wickets?$/);
      else {
        expect(second.wickets === 10 || second.balls === 120).toBe(true);
        expect(state.result).toMatch(second.runs === first.runs ? /tied/ : /won by \d+ runs?$/);
      }
    }
  });

  it('never dismisses a batter off a free hit except by run out', () => {
    for (const { balls } of innings) {
      let free = false;
      for (const b of balls) {
        if (free && b.wicket) expect(b.wicket.kind).toBe('runout');
        if (b.extra === 'noball') free = true;
        else if (b.legal) free = false;
      }
    }
  });

  it('rebuilds the same scoreboard from the stored balls alone', () => {
    let state = start();
    for (const b of allBalls) {
      state = applyBall(match, state, b);
      expect(b.score.runs).toBe(currentInnings(state).runs);
    }
    expect(state).toEqual(games.at(-1)!.state);
  });

  it('produces believable T20 totals', () => {
    const firsts = games.map((g) => g.state.innings[0]!.runs).sort((a, b) => a - b);
    const median = firsts[100]!;
    expect(median).toBeGreaterThan(130);
    expect(median).toBeLessThan(200);
  });
});
