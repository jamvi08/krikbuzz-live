import { surname } from './scoring.ts';
import type { Ball, MatchInfo, MatchState } from './types.ts';

/** A ball worth stopping for, and whether it is good or bad news for this fan. */
export interface Moment {
  seq: number;
  kind: 'four' | 'six' | 'wicket';
  mood: 'happy' | 'sad';
  text: string;
  /** Team and score after the ball. */
  score: string;
}

/** `state` is the scoreboard after `ball`. A fan without a team enjoys everything. */
export function momentOf(match: MatchInfo, state: MatchState, ball: Ball, team: string | null): Moment | null {
  const kind = ball.wicket ? 'wicket' : ball.runsBat === 6 ? 'six' : ball.runsBat === 4 ? 'four' : null;
  const inn = state.innings[ball.innings - 1];
  if (!kind || !inn) return null;

  const goodFor = kind === 'wicket' ? inn.bowling : inn.batting;
  const sad = team !== goodFor && match.teams.some(({ id }) => id === team);

  let text: string;
  if (ball.wicket) {
    const { player } = ball.wicket;
    const runs = inn.batters.find(({ name }) => name === player)?.runs ?? 0;
    text = sad ? `We lose ${surname(player)} for ${runs}` : `${surname(player)} is out for ${runs}`;
  } else if (sad) {
    text = `${surname(ball.batter)} hits ${surname(ball.bowler)} for ${kind}`;
  } else {
    text = kind === 'six' ? `What a hit from ${surname(ball.batter)}` : `${surname(ball.batter)} finds the rope`;
  }
  const { short } = match.teams.find(({ id }) => id === inn.batting)!;
  return { seq: ball.seq, kind, mood: sad ? 'sad' : 'happy', text, score: `${short} ${ball.score.runs}/${ball.score.wickets}` };
}
