import type { MatchInfo, Player } from '@web/types.ts';

export const ROLES: Record<Player['role'], string> = { bat: 'Batter', wk: 'Wicket-keeper', all: 'All-rounder', bowl: 'Bowler' };

/** For fans who are only here to watch. */
export const NEUTRAL = 'none';

/** The match and the team, the last choice at the end. */
export type Choices = [match: string, team: string][];

/**
 * What this fan would say if we asked, or null if we have to. Whoever is with a team in one match
 * is with them in the next, and whoever only watches is not asked in every match.
 */
export function teamIn(match: Pick<MatchInfo, 'id' | 'teams'>, choices: Choices): string | null {
  const plays = (team: string) => match.teams.some(({ id }) => id === team);
  const here = choices.findLast(([id, team]) => id === match.id && (team === NEUTRAL || plays(team)));
  const before = here ?? choices.findLast(([, team]) => plays(team));
  return before?.[1] ?? (choices.at(-1)?.[1] === NEUTRAL ? NEUTRAL : null);
}
