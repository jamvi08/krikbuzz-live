import { currentInnings, describeBall, oversText, runRate, surname, teamById } from '@web/scoring.ts';
import type { Ball, BatterLine, BowlerLine, Innings } from '@web/types.ts';
import type { Board } from './store.ts';

/** The small pieces of the scoreboard that the Live screen reads. Plain values, so that it is easy to see whether one changed. */

export const innings = ({ state }: Board): Innings | null => (state ? currentInnings(state) : null);

export interface BatterRow {
  name: string;
  strike: boolean;
  how: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  rate: string;
}

export function howOut(out: BatterLine['out']): string {
  if (!out) return 'not out';
  const { kind, bowler, fielder } = out;
  switch (kind) {
    case 'caught':
      return `c ${fielder} b ${bowler}`;
    case 'stumped':
      return `st ${fielder} b ${bowler}`;
    case 'runout':
      return `run out (${fielder})`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'bowled':
      return `b ${bowler}`;
  }
}

export function batterRow(inn: Innings | null | undefined, line: BatterLine | undefined): BatterRow | null {
  if (!inn || !line) return null;
  const { name, runs, balls, fours, sixes, out } = line;
  return { name, runs, balls, fours, sixes, strike: !inn.done && name === inn.striker, how: howOut(out), rate: (balls ? (runs * 100) / balls : 0).toFixed(1) };
}

export interface BowlerRow {
  name: string;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: string;
}

export function bowlerRow(line: BowlerLine | undefined): BowlerRow | null {
  if (!line) return null;
  const { name, balls, maidens, runs, wickets } = line;
  return { name, overs: oversText(balls), maidens, runs, wickets, economy: runRate(runs, balls).toFixed(2) };
}

/** One of the two who are batting. */
export const atTheCrease = (place: 0 | 1) => (board: Board) => {
  const inn = innings(board);
  return batterRow(inn, inn?.batters.filter(({ out }) => !out)[place]);
};

export const bowling = (board: Board) => {
  const inn = innings(board);
  return bowlerRow(inn?.bowlers.find(({ name }) => name === inn.over.bowler));
};

/** One line of ball by ball. */
export interface FeedRow {
  seq: number;
  ball: Ball;
  /** "12.4", and who bowled to whom. */
  number: string;
  who: string;
  text: string;
  /** What finished with this ball, and the score by then. */
  end: { title: string; score: string } | null;
}

/** Newest first. A row stays the same object until something about it changes, so an ordinary ball draws one new row and no other. */
export function feedReader(): (board: Board) => FeedRow[] {
  let known = new Map<number, FeedRow>();
  return (board) => {
    const { match, balls, lines } = board;
    const inn = innings(board);
    if (!match || !inn) return [];
    const next = new Map<number, FeedRow>();
    balls.forEach((ball, i) => {
      const newer = balls[i - 1];
      const over = newer ? newer.innings !== ball.innings || newer.loop !== ball.loop : inn.done;
      const title = over ? 'End of innings' : ball.legal && ball.ball === 6 ? `End of over ${ball.over}` : null;
      const text = lines.get(ball.seq) ?? describeBall(ball);
      const before = known.get(ball.seq);
      if (before && before.text === text && (before.end?.title ?? null) === title) return next.set(ball.seq, before);
      // Teams take turns batting first from one match to the next.
      const { short } = match.teams[(ball.loop + ball.innings) % 2 === 0 ? 0 : 1];
      next.set(ball.seq, {
        seq: ball.seq,
        ball,
        number: `${ball.over - 1}.${ball.ball}`,
        who: `${surname(ball.bowler)} to ${surname(ball.batter)}`,
        text,
        end: title === null ? null : { title, score: `${short} ${ball.score.runs}/${ball.score.wickets}` },
      });
    });
    known = next;
    return [...next.values()];
  };
}

/** What a screen reader should say about the newest ball. Reading out every ball would never let it finish. */
export function newsOf(ball: Ball): string | null {
  const big = ball.wicket !== null || ball.runsBat >= 4;
  if (!big && !(ball.legal && ball.ball === 6)) return null;
  const score = `${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`;
  return big ? `${describeBall(ball)} ${score}` : `End of over ${ball.over}. ${score}`;
}

export const teamName = (board: Board, inn: Innings) => teamById(board.match!, inn.batting).name;
