import type { Ball, BowlerLine, Innings, MatchInfo, MatchState, Team } from './types.ts';

/**
 * The browser's copy of the scoring rules in backend/internal/cricket/scoring.go,
 * so a phone can update the whole scoreboard from one small ball message.
 * web/test/parity.test.ts checks that both copies agree on 200 matches.
 */

export const oversText = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;

export const runRate = (runs: number, balls: number) =>
  balls === 0 ? 0 : Math.round((runs * 600) / balls) / 100;

export const teamById = (match: MatchInfo, id: string): Team =>
  match.teams[0].id === id ? match.teams[0] : match.teams[1];

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const surname = (name: string) => name.slice(name.lastIndexOf(' ') + 1);

function newInnings(match: MatchInfo, number: 1 | 2, batting: Team, bowling: Team, target: number | null): Innings {
  const [first, second] = batting.players;
  const line = (name: string) => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
  return {
    number,
    batting: batting.id,
    bowling: bowling.id,
    runs: 0,
    wickets: 0,
    balls: 0,
    extras: { wide: 0, noball: 0, bye: 0, legbye: 0 },
    batters: [line(first!.name), line(second!.name)],
    bowlers: [],
    striker: first!.name,
    nonStriker: second!.name,
    freeHit: false,
    over: { number: 0, bowler: null, runs: 0, conceded: 0, balls: [] },
    overRuns: [],
    fallOfWickets: [],
    partnership: { runs: 0, balls: 0 },
    target,
    done: false,
  };
}

/** A fresh match. Teams take turns batting first so the loop is not repetitive. */
export function newLoop(match: MatchInfo, loop: number, seq = 0): MatchState {
  const [a, b] = match.teams;
  const [batting, bowling] = loop % 2 === 1 ? [a, b] : [b, a];
  return { matchId: match.id, loop, seq, innings: [newInnings(match, 1, batting, bowling, null)], result: null, points: {} };
}

function startChase(match: MatchInfo, state: MatchState) {
  const first = state.innings[0]!;
  state.innings.push(
    newInnings(match, 2, teamById(match, first.bowling), teamById(match, first.batting), first.runs + 1),
  );
}

export const currentInnings = (state: MatchState): Innings => state.innings[state.innings.length - 1]!;

/** The state the next ball will be bowled in: rolls into the chase or the next loop when needed. */
export function readyForNextBall(match: MatchInfo, state: MatchState): MatchState {
  if (state.result) return newLoop(match, state.loop + 1, state.seq);
  if (!currentInnings(state).done) return state;
  const next = structuredClone(state);
  startChase(match, next);
  return next;
}

function bowlerLine(inn: Innings, name: string): BowlerLine {
  let line = inn.bowlers.find((b) => b.name === name);
  if (!line) {
    line = { name, balls: 0, runs: 0, wickets: 0, maidens: 0 };
    inn.bowlers.push(line);
  }
  return line;
}

/** Runs the batters physically ran, which decides who is on strike. */
function runsRan(ball: Ball): number {
  if (ball.extra === 'wide') return ball.extras - 1;
  if (ball.extra === 'bye' || ball.extra === 'legbye') return ball.extras;
  return ball.runsBat;
}

export function applyBall(match: MatchInfo, prev: MatchState, ball: Ball): MatchState {
  const state = ball.loop === prev.loop ? structuredClone(prev) : newLoop(match, ball.loop, prev.seq);
  if (ball.innings === 2 && state.innings.length === 1) startChase(match, state);
  const inn = currentInnings(state);

  if (inn.over.number !== ball.over) {
    inn.over = { number: ball.over, bowler: ball.bowler, runs: 0, conceded: 0, balls: [] };
  }
  const batter = inn.batters.find((b) => b.name === ball.batter);
  if (!batter) throw new Error(`seq ${ball.seq}: ${ball.batter} is not batting`);
  const bowler = bowlerLine(inn, ball.bowler);

  // Runs
  inn.runs += ball.runs;
  inn.over.runs += ball.runs;
  inn.partnership.runs += ball.runs;
  if (ball.extra) inn.extras[ball.extra] += ball.extras;
  batter.runs += ball.runsBat;
  if (ball.runsBat === 4) batter.fours++;
  if (ball.runsBat === 6) batter.sixes++;
  // Byes and leg-byes are not the bowler's fault.
  const conceded = ball.extra === 'bye' || ball.extra === 'legbye' ? 0 : ball.runs;
  bowler.runs += conceded;
  inn.over.conceded += conceded;

  // Balls: a wide is not faced, and neither a wide nor a no-ball counts towards the over.
  if (ball.extra !== 'wide') {
    batter.balls++;
    inn.partnership.balls++;
  }
  if (ball.legal) {
    inn.balls++;
    bowler.balls++;
  }
  inn.over.balls.push(ballSymbol(ball));

  if (runsRan(ball) % 2 === 1) swapStrike(inn);

  if (ball.wicket) {
    const { kind, player, fielder } = ball.wicket;
    inn.wickets++;
    if (kind !== 'runout') bowler.wickets++;
    inn.batters.find((b) => b.name === player)!.out = { kind, bowler: ball.bowler, fielder };
    inn.fallOfWickets.push({ wicket: inn.wickets, runs: inn.runs, overs: oversText(inn.balls), player });
    inn.partnership = { runs: 0, balls: 0 };
    const next = teamById(match, inn.batting).players[inn.batters.length]?.name ?? null;
    if (next) inn.batters.push({ name: next, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
    if (inn.striker === player) inn.striker = next;
    else inn.nonStriker = next;
  }

  // A free hit stays in force through wides and further no-balls until a legal ball is bowled.
  if (ball.extra === 'noball') inn.freeHit = true;
  else if (ball.legal) inn.freeHit = false;

  const allOut = inn.wickets === teamById(match, inn.batting).players.length - 1;
  const chased = inn.target !== null && inn.runs >= inn.target;
  const overDone = ball.legal && inn.balls % 6 === 0;
  inn.done = allOut || chased || inn.balls === match.overs * 6;
  const maiden = overDone && inn.over.conceded === 0;
  if (overDone) {
    if (maiden) bowler.maidens++;
    swapStrike(inn);
  }
  if (overDone || inn.done) inn.overRuns.push(inn.over.runs);
  if (inn.done && inn.number === 2) state.result = resultText(match, inn);

  award(state, inn, ball, batter.runs, bowler.wickets, maiden);
  state.seq = ball.seq;
  return state;
}

/** What a player earns for the fans who have them in their five. */
export const POINTS = {
  /** On top of the runs. */
  four: 1,
  six: 2,
  fifty: 8,
  hundred: 16,
  /** Out without a run. */
  duck: -2,
  wicket: 20,
  /** Bowled or lbw: nobody helped. */
  direct: 8,
  thirdWicket: 8,
  dot: 1,
  maiden: 12,
  catch: 8,
  /** Also for a stumping. */
  runOut: 12,
} as const;

function award(state: MatchState, inn: Innings, ball: Ball, runs: number, wickets: number, maiden: boolean) {
  const points = (state.points ??= {}); // a server from before this game does not send any
  const earn = (name: string | null, n: number) => {
    if (n && name) points[name] = (points[name] ?? 0) + n;
  };
  const { batter, bowler, runsBat, wicket } = ball;
  const reached = (mark: number) => runs >= mark && runs - runsBat < mark;
  earn(batter, runsBat);
  if (runsBat === 4) earn(batter, POINTS.four);
  if (runsBat === 6) earn(batter, POINTS.six);
  if (reached(50)) earn(batter, POINTS.fifty);
  if (reached(100)) earn(batter, POINTS.hundred);
  if (ball.legal && ball.runs === 0) earn(bowler, POINTS.dot);
  if (maiden) earn(bowler, POINTS.maiden);
  if (!wicket) return;
  if (inn.batters.find(({ name }) => name === wicket.player)!.runs === 0) earn(wicket.player, POINTS.duck);
  if (wicket.kind === 'bowled' || wicket.kind === 'lbw') earn(bowler, POINTS.direct);
  else earn(wicket.fielder, wicket.kind === 'caught' ? POINTS.catch : POINTS.runOut);
  if (wicket.kind === 'runout') return;
  earn(bowler, POINTS.wicket);
  if (wickets === 3) earn(bowler, POINTS.thirdWicket);
}

function swapStrike(inn: Innings) {
  [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
}

function resultText(match: MatchInfo, chase: Innings): string {
  const target = chase.target!;
  const batting = teamById(match, chase.batting);
  if (chase.runs >= target) {
    return `${batting.name} won by ${plural(batting.players.length - 1 - chase.wickets, 'wicket')}`;
  }
  if (chase.runs === target - 1) return 'Match tied';
  return `${teamById(match, chase.bowling).name} won by ${plural(target - 1 - chase.runs, 'run')}`;
}

/** Where the match stands, in a few words. */
export function situation(match: MatchInfo, state: MatchState): string {
  if (state.result) return state.result;
  const inn = currentInnings(state);
  if (inn.target !== null) return `Need ${inn.target - inn.runs} from ${plural(match.overs * 6 - inn.balls, 'ball')}`;
  return inn.done
    ? `${teamById(match, inn.bowling).name} need ${inn.runs + 1} to win`
    : `${teamById(match, inn.batting).name} are batting first`;
}

/** Short label for the "this over" strip: 0, 1, 4, 6, W, wd, 2wd, nb, 4nb, 1b, 2lb. */
export function ballSymbol(ball: Ball): string {
  if (ball.wicket) return 'W';
  const count = (n: number, label: string) => (n > 1 ? `${n}${label}` : label);
  switch (ball.extra) {
    case 'wide':
      return count(ball.extras, 'wd');
    case 'noball':
      return ball.runsBat ? `${ball.runsBat}nb` : 'nb';
    case 'bye':
      return `${ball.extras}b`;
    case 'legbye':
      return `${ball.extras}lb`;
    default:
      return String(ball.runsBat);
  }
}

/** The same label in words, for screen readers. */
export function symbolName(symbol: string): string {
  if (symbol === 'W') return 'wicket';
  if (symbol === '0') return 'no run';
  const [, count, kind] = /^(\d*)(\D*)$/.exec(symbol)!;
  const runs = count && plural(Number(count), 'run');
  const extra = { wd: 'wide', nb: 'no-ball', b: 'bye', lb: 'leg-bye' }[kind!];
  return [extra, runs].filter(Boolean).join(', ');
}

/** Plain factual line for a ball. Shown until (and whenever) AI commentary is unavailable. */
export function describeBall(ball: Ball): string {
  const where = ball.zone ? ` to ${ball.zone}` : '';
  if (ball.wicket) {
    const { kind, player, fielder } = ball.wicket;
    switch (kind) {
      case 'caught':
        return `Out! ${player} is caught by ${fielder}.`;
      case 'stumped':
        return `Out! ${player} is stumped by ${fielder}.`;
      case 'runout':
        return `Out! ${player} is run out by ${fielder}.`;
      case 'lbw':
        return `Out! ${player} is trapped lbw.`;
      case 'bowled':
        return `Out! ${player} is bowled.`;
    }
  }
  switch (ball.extra) {
    case 'wide':
      return ball.extras > 1 ? `Wide, and they pick up ${ball.extras} in all.` : 'Wide.';
    case 'noball':
      return ball.runsBat ? `No-ball, and ${plural(ball.runsBat, 'run')} off the bat${where}. Free hit next.` : 'No-ball. Free hit next.';
    case 'bye':
      return `${plural(ball.extras, 'bye')}.`;
    case 'legbye':
      return `${plural(ball.extras, 'leg-bye')}.`;
  }
  const { shot } = ball;
  // Whoever scores by hand only says what the ball brought.
  if (!shot) return ball.runsBat === 6 ? 'Six!' : ball.runsBat === 4 ? 'Four!' : ball.runsBat === 0 ? 'No run.' : `${plural(ball.runsBat, 'run')}.`;
  if (ball.runsBat === 6) return `Six! ${shot[0]!.toUpperCase()}${shot.slice(1)}${where}.`;
  if (ball.runsBat === 4) return `Four! ${shot[0]!.toUpperCase()}${shot.slice(1)}${where}.`;
  if (ball.runsBat === 0) return `No run, ${shot}.`;
  return `${plural(ball.runsBat, 'run')}, ${shot}${where}.`;
}
