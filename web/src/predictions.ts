import { currentInnings, plural } from './scoring.ts';
import type { MatchInfo, MatchState, MatchStatus, OverId } from './types.ts';

// Which over comes next, and how to say it. My Five and the phone app use this.

/** The next over nobody has bowled a ball of: the only one the app offers. Null if there is none. */
export function nextOver(match: MatchInfo, state: MatchState, play: MatchStatus | null = null): OverId | null {
  if (play?.phase === 'finished') return null;
  const inn = currentInnings(state);
  if (!inn.done && inn.over.number < match.overs) {
    return { loop: state.loop, innings: inn.number, over: inn.over.number + 1 };
  }
  if (inn.number === 1) return { loop: state.loop, innings: 2, over: 1 };
  if (play && !play.repeats) return null;
  return { loop: state.loop + 1, innings: 1, over: 1 };
}

/** When the next over starts, to follow "Your five starts". */
export function whenItStarts(state: MatchState, next: OverId): string {
  const inn = currentInnings(state);
  const underWay = inn.over.number > inn.overRuns.length;
  return `when over ${next.over} starts, ${underWay ? `in ${plural(6 - (inn.balls % 6), 'ball')}` : 'with the next ball'}.`;
}

/** "over 7", or with the innings or match when that is not the one being played. */
export function overName(id: OverId, state: MatchState): string {
  if (id.loop > state.loop) return `over ${id.over} of the next match`;
  if (id.innings > currentInnings(state).number) return `over ${id.over} of the second innings`;
  return `over ${id.over}`;
}
