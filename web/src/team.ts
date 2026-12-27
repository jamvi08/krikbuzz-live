import { useSyncExternalStore } from 'react';

/** The team this fan is with, kept on this phone. */

/** For fans who are only here to watch. */
export const NEUTRAL = 'none';

const KEY = 'krikbuzz.team';

function load(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

let team = load();
const listeners = new Set<() => void>();

function choose(next: string) {
  team = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Storage is blocked: it holds until the page is closed.
  }
  for (const listener of listeners) listener();
}

/** `team` is a team's id, NEUTRAL, or null for a fan who has not been asked yet. */
export function useTeam() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => team,
  );
  return { team: current, choose };
}
