import { useSyncExternalStore } from 'react';
import type { MatchInfo } from './types.ts';

/** The team this fan is with in each match, kept on this phone. */

/** For fans who are only here to watch. */
export const NEUTRAL = 'none';

const KEY = 'krikbuzz.teams';
/** From when there was only one match. */
const OLD_KEY = 'krikbuzz.team';
const KEEP = 30;

/** The match and the team, the last choice at the end. */
export type Choices = [match: string, team: string][];

function load(): Choices {
  try {
    const old = localStorage.getItem(OLD_KEY);
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? (old ? [['demo', old]] : []);
  } catch {
    return [];
  }
}

/**
 * What this fan would say if we asked, or null if we have to. Whoever is with a team in one
 * match is with them in the next, and whoever only watches is not asked in every match.
 */
export function teamIn(match: Pick<MatchInfo, 'id' | 'teams'>, choices: Choices): string | null {
  const plays = (team: string) => match.teams.some(({ id }) => id === team);
  const here = choices.findLast(([id, team]) => id === match.id && (team === NEUTRAL || plays(team)));
  const before = here ?? choices.findLast(([, team]) => plays(team));
  return before?.[1] ?? (choices.at(-1)?.[1] === NEUTRAL ? NEUTRAL : null);
}

let choices = load();
const listeners = new Set<() => void>();

function choose(matchId: string, team: string) {
  choices = [...choices.filter(([id]) => id !== matchId), [matchId, team] as Choices[number]].slice(-KEEP);
  try {
    localStorage.setItem(KEY, JSON.stringify(choices));
  } catch {
    // Storage is blocked: it holds until the page is closed.
  }
  for (const listener of listeners) listener();
}

/** `team` is a team's id, NEUTRAL, or null for a fan who has to be asked. */
export function useTeam(match: MatchInfo | undefined) {
  const all = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => choices,
  );
  return { team: match ? teamIn(match, all) : null, choose: (team: string) => match && choose(match.id, team) };
}
