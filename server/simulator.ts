import { randomInt } from 'node:crypto';
import { applyBall, currentInnings, oversText, readyForNextBall } from '../shared/scoring.ts';
import type { Ball, Extra, Innings, MatchInfo, MatchState, Player, Team, WicketKind } from '../shared/types.ts';

export type Rng = () => number;

/** Unpredictable by default: fans are guessing these outcomes for points. */
export const secureRng: Rng = () => randomInt(0, 2 ** 32) / 2 ** 32;

type Stroke = { shot: string; zones: string[]; lengths: string[] };
const s = (shot: string, zones: string[], lengths: string[]): Stroke => ({ shot, zones, lengths });

const FULL = ['full', 'half-volley', 'yorker'];
const SHORT = ['short', 'back of a length'];
const GOOD = ['good length', 'back of a length', 'full'];

const STROKES = {
  six: [
    s('lofted drive', ['long-off', 'long-on', 'extra cover'], ['full', 'half-volley']),
    s('pull', ['deep mid-wicket', 'deep square leg'], SHORT),
    s('slog sweep', ['deep mid-wicket', 'cow corner'], ['full', 'good length']),
    s('pick-up flick', ['deep square leg', 'fine leg'], ['full', 'good length']),
  ],
  four: [
    s('cover drive', ['cover', 'extra cover'], ['full', 'half-volley']),
    s('straight drive', ['long-off', 'long-on'], ['full', 'half-volley']),
    s('square cut', ['point', 'backward point'], SHORT),
    s('pull', ['mid-wicket', 'square leg'], SHORT),
    s('flick', ['fine leg', 'mid-wicket'], ['full', 'good length']),
    s('late cut', ['third man'], ['good length', 'back of a length']),
  ],
  run: [
    s('push', ['cover', 'mid-off', 'mid-on'], GOOD),
    s('tuck', ['mid-wicket', 'square leg'], GOOD),
    s('drive', ['long-off', 'long-on', 'sweeper cover'], FULL),
    s('dab', ['third man', 'backward point'], ['good length', 'back of a length']),
    s('pull', ['deep square leg', 'deep mid-wicket'], SHORT),
  ],
  dot: [
    s('defended', [], GOOD),
    s('beaten outside off', [], ['good length', 'back of a length']),
    s('driven straight to the fielder', ['cover', 'mid-off'], FULL),
    s('left alone', [], ['good length', 'back of a length']),
    s('dug out', [], ['yorker']),
  ],
  caught: [
    s('mistimed pull', ['deep mid-wicket', 'deep square leg'], SHORT),
    s('lofted drive', ['long-off', 'long-on'], ['full', 'half-volley']),
    s('miscued slog', ['long-on', 'cow corner'], ['good length', 'full']),
    s('loose drive', ['cover', 'backward point'], ['full', 'good length']),
  ],
} satisfies Record<string, Stroke[]>;

const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;

function weighted<K extends string>(rng: Rng, weights: Record<K, number>): K {
  const entries = Object.entries(weights) as [K, number][];
  let roll = rng() * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [key, w] of entries) {
    roll -= w;
    if (roll < 0) return key;
  }
  return entries[0]![0];
}

function chooseBowler(match: MatchInfo, inn: Innings, team: Team, rng: Rng): string {
  const quota = Math.ceil(match.overs / 5) * 6;
  const bowled = (p: Player) => inn.bowlers.find((b) => b.name === p.name)?.balls ?? 0;
  const eligible = team.players.filter((p) => p.bowls && p.name !== inn.over.bowler && bowled(p) < quota);
  // Specialists are twice as likely to get the ball as all-rounders.
  const weights = Object.fromEntries(eligible.map((p) => [p.name, p.role === 'bowl' ? 2 : 1]));
  return weighted(rng, weights);
}

/** How hard the batting side is attacking: 1 is normal. */
function aggression(match: MatchInfo, inn: Innings): number {
  const ballsLeft = match.overs * 6 - inn.balls;
  if (inn.target !== null) {
    const required = ((inn.target - inn.runs) * 6) / ballsLeft;
    return Math.min(1.7, Math.max(0.75, required / 8.5));
  }
  const progress = inn.balls / (match.overs * 6);
  return progress < 0.3 ? 1.1 : progress < 0.75 ? 0.9 : 1.4;
}

type Outcome = '0' | '1' | '2' | '3' | '4' | '6' | 'wicket' | Extra;

/** Bowls the next delivery and returns it with the state it leads to. */
export function simulateBall(
  match: MatchInfo,
  current: MatchState,
  rng: Rng = secureRng,
  now: Date = new Date(),
): { ball: Ball; state: MatchState } {
  const before = readyForNextBall(match, current);
  const inn = currentInnings(before);
  const [battingTeam, bowlingTeam] =
    match.teams[0].id === inn.batting ? match.teams : [match.teams[1], match.teams[0]];

  const over = Math.floor(inn.balls / 6) + 1;
  const bowlerName = inn.over.number === over ? inn.over.bowler! : chooseBowler(match, inn, bowlingTeam, rng);
  const bowler = bowlingTeam.players.find((p) => p.name === bowlerName)!;
  const batter = battingTeam.players.find((p) => p.name === inn.striker)!;

  const attack = aggression(match, inn);
  const skill = batter.role === 'bowl' ? 0.5 : batter.role === 'all' ? 0.9 : 1.05;
  const outcome = weighted<Outcome>(rng, {
    '0': 33 / attack,
    '1': 38,
    '2': 6.5,
    '3': 0.4,
    '4': 11 * attack * skill,
    '6': 5.5 * attack * attack * skill,
    wicket: (5 * attack) / skill,
    wide: 3.2,
    noball: 0.5,
    bye: 0.5,
    legbye: 1,
  });

  let runsBat = 0;
  let extras = 0;
  let extra: Extra | null = null;
  let wicket: Ball['wicket'] = null;
  let stroke: Stroke | null = null;

  switch (outcome) {
    case '0':
      stroke = pick(rng, STROKES.dot);
      break;
    case '1':
    case '2':
    case '3':
      runsBat = Number(outcome);
      stroke = pick(rng, STROKES.run);
      break;
    case '4':
      runsBat = 4;
      stroke = pick(rng, STROKES.four);
      break;
    case '6':
      runsBat = 6;
      stroke = pick(rng, STROKES.six);
      break;
    case 'wide':
      extra = 'wide';
      extras = Number(weighted(rng, { '1': 90, '2': 6, '5': 4 }));
      break;
    case 'noball':
      extra = 'noball';
      extras = 1;
      runsBat = Number(weighted(rng, { '0': 45, '1': 30, '4': 15, '6': 10 }));
      if (runsBat) stroke = pick(rng, runsBat === 6 ? STROKES.six : runsBat === 4 ? STROKES.four : STROKES.run);
      break;
    case 'bye':
    case 'legbye':
      extra = outcome;
      extras = Number(weighted(rng, { '1': 80, '4': 20 }));
      break;
    case 'wicket': {
      const kind: WicketKind = inn.freeHit
        ? 'runout'
        : weighted(rng, {
            caught: 60,
            bowled: 18,
            lbw: 10,
            runout: 7,
            stumped: bowler.bowls === 'spin' ? 8 : 0,
          });
      const keeper = bowlingTeam.players.find((p) => p.role === 'wk')!;
      const outfielders = bowlingTeam.players.filter((p) => p !== keeper && p !== bowler);
      if (kind === 'caught') stroke = pick(rng, STROKES.caught);
      if (kind === 'runout') {
        stroke = pick(rng, STROKES.run);
        runsBat = rng() < 0.5 ? 1 : 0;
      }
      wicket = {
        kind,
        player: kind === 'runout' && rng() < 0.5 ? inn.nonStriker! : inn.striker!,
        fielder:
          kind === 'stumped' ? keeper.name : kind === 'caught' || kind === 'runout' ? pick(rng, outfielders).name : null,
      };
      break;
    }
  }

  const legal = extra !== 'wide' && extra !== 'noball';
  const ball: Ball = {
    type: 'ball',
    matchId: match.id,
    seq: current.seq + 1,
    loop: before.loop,
    innings: inn.number,
    over,
    ball: (inn.balls % 6) + 1,
    batter: inn.striker!,
    nonStriker: inn.nonStriker!,
    bowler: bowlerName,
    runsBat,
    extras,
    extra,
    runs: runsBat + extras,
    legal,
    wicket,
    shot: stroke?.shot ?? null,
    zone: stroke?.zones.length ? pick(rng, stroke.zones) : null,
    length: stroke ? pick(rng, stroke.lengths) : pick(rng, GOOD),
    speed: bowler.bowls === 'pace' ? 126 + Math.floor(rng() * 23) : 78 + Math.floor(rng() * 18),
    score: { runs: 0, wickets: 0, overs: '' },
    ts: now.toISOString(),
  };

  const state = applyBall(match, before, ball);
  const after = currentInnings(state);
  ball.score = { runs: after.runs, wickets: after.wickets, overs: oversText(after.balls) };
  return { ball, state };
}
