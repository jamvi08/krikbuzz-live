import { describe, expect, it } from 'vitest';
import { applyBall, currentInnings, oversText, runRate } from '../shared/scoring.ts';
import type { Ball } from '../shared/types.ts';
import { ball, match, start } from './helpers.ts';

const play = (...balls: Partial<Ball>[]) =>
  currentInnings(balls.reduce((state, b) => applyBall(match, state, ball(b)), start()));

const OPENER = 'Ishaan Velkar';
const PARTNER = 'Rohan Naik';

describe('overs and run rate', () => {
  it('counts six balls to an over', () => {
    expect([0, 5, 6, 7, 119, 120].map(oversText)).toEqual(['0.0', '0.5', '1.0', '1.1', '19.5', '20.0']);
  });

  it('divides by balls, not by the decimal overs figure', () => {
    expect(runRate(10, 9)).toBe(6.67); // 1.3 overs is 1.5 overs of cricket
    expect(runRate(0, 0)).toBe(0);
  });
});

describe('extras', () => {
  it('a wide adds a run but no ball to anyone', () => {
    const inn = play({ extra: 'wide', extras: 1 });
    expect(inn).toMatchObject({ runs: 1, balls: 0, striker: OPENER, extras: { wide: 1 } });
    expect(inn.batters[0]).toMatchObject({ runs: 0, balls: 0 });
    expect(inn.bowlers[0]).toMatchObject({ runs: 1, balls: 0 });
  });

  it('a wide with one run taken swaps the batters', () => {
    expect(play({ extra: 'wide', extras: 2 })).toMatchObject({ runs: 2, balls: 0, striker: PARTNER });
  });

  it('a no-ball hit for four gives 5 runs, 4 to the batter, and a free hit', () => {
    const inn = play({ extra: 'noball', extras: 1, runsBat: 4 });
    expect(inn).toMatchObject({ runs: 5, balls: 0, freeHit: true });
    expect(inn.batters[0]).toMatchObject({ runs: 4, balls: 1, fours: 1 });
    expect(inn.bowlers[0]).toMatchObject({ runs: 5, balls: 0 });
  });

  it('a free hit survives a wide and ends on a legal ball', () => {
    const noball = { extra: 'noball', extras: 1 } as const;
    expect(play(noball, { extra: 'wide', extras: 1 }).freeHit).toBe(true);
    expect(play(noball, { extra: 'wide', extras: 1 }, {}).freeHit).toBe(false);
  });

  it('byes and leg-byes are legal, and are not charged to the bowler or credited to the batter', () => {
    const inn = play({ extra: 'bye', extras: 4 }, { extra: 'legbye', extras: 1 });
    expect(inn).toMatchObject({ runs: 5, balls: 2, striker: PARTNER, extras: { bye: 4, legbye: 1 } });
    expect(inn.batters[0]).toMatchObject({ runs: 0, balls: 2 });
    expect(inn.bowlers[0]).toMatchObject({ runs: 0, balls: 2 });
  });
});

describe('strike and overs', () => {
  it('odd runs swap the strike and even runs do not', () => {
    expect(play({ runsBat: 1 }).striker).toBe(PARTNER);
    expect(play({ runsBat: 2 }).striker).toBe(OPENER);
    expect(play({ runsBat: 3 }).striker).toBe(PARTNER);
  });

  it('the batters change ends after six legal balls, however many wides there were', () => {
    const five = Array.from({ length: 5 }, () => ({}));
    const wide = { extra: 'wide', extras: 1 } as const;
    expect(play(...five, wide)).toMatchObject({ balls: 5, striker: OPENER, overRuns: [] });
    expect(play(...five, wide, {})).toMatchObject({ balls: 6, striker: PARTNER, overRuns: [1] });
  });

  it('a single off the last ball keeps the same batter on strike', () => {
    expect(play(...Array.from({ length: 5 }, () => ({})), { runsBat: 1 }).striker).toBe(OPENER);
  });

  it('byes do not spoil a maiden but a wide does', () => {
    const five = Array.from({ length: 5 }, () => ({}));
    expect(play(...five, { extra: 'bye', extras: 4 }).bowlers[0]!.maidens).toBe(1);
    expect(play(...five, { extra: 'wide', extras: 1 }, {}).bowlers[0]!.maidens).toBe(0);
  });
});

describe('wickets', () => {
  it('brings in the next batter and credits the bowler', () => {
    const inn = play({ runsBat: 2 }, { wicket: { kind: 'bowled', player: OPENER, fielder: null } });
    expect(inn).toMatchObject({ wickets: 1, striker: 'Advait Sawant', nonStriker: PARTNER, partnership: { runs: 0, balls: 0 } });
    expect(inn.batters[0]!.out).toMatchObject({ kind: 'bowled', bowler: 'Harsha Mudigonda' });
    expect(inn.bowlers[0]!.wickets).toBe(1);
    expect(inn.fallOfWickets).toEqual([{ wicket: 1, runs: 2, overs: '0.2', player: OPENER }]);
  });

  it('a run out counts the finished run, replaces the right batter and is not the bowler’s wicket', () => {
    const inn = play({ runsBat: 1, wicket: { kind: 'runout', player: PARTNER, fielder: 'Pranav Goud' } });
    // They crossed, so the partner was on strike when run out.
    expect(inn).toMatchObject({ runs: 1, wickets: 1, striker: 'Advait Sawant', nonStriker: OPENER });
    expect(inn.bowlers[0]!.wickets).toBe(0);
  });
});
