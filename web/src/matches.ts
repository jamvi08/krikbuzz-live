import { useEffect, useSyncExternalStore } from 'react';
import { request } from './session.ts';
import type { MatchSummary, Phase } from './types.ts';

/** All the matches there are, and the one this fan is watching. */

/** How a match is doing, in a word. */
export const PHASES: Record<Phase, string> = { live: 'Live', upcoming: 'Soon', paused: 'Paused', finished: 'Finished', off: 'Off' };

/** "7:30 pm", with the date if that is not today. */
export function when(ts: string): string {
  const at = new Date(ts);
  const time = { hour: 'numeric', minute: '2-digit' } as const;
  const today = at.toDateString() === new Date().toDateString();
  return at.toLocaleString([], today ? time : { day: 'numeric', month: 'short', ...time });
}

export const DEMO = 'demo';
const KEY = 'krikbuzz.match';
const EVERY_MS = 5000;

interface Matches {
  /** Null until the server has sent them. */
  list: MatchSummary[] | null;
  /** The last try did not work. */
  failed: boolean;
}

let matches: Matches = { list: null, failed: false };
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export async function refreshMatches() {
  try {
    const { matches: list } = await request<{ matches: MatchSummary[] }>('GET', '/api/matches');
    matches = { list, failed: false };
  } catch {
    matches = { ...matches, failed: true };
  }
  changed();
}

/** The list comes on opening the page and on coming back to it, and every few seconds while the fan looks at it. */
export function useMatches(looking: boolean): Matches {
  useEffect(() => {
    const look = () => void (document.visibilityState === 'visible' && refreshMatches());
    look();
    const timer = looking ? setInterval(look, EVERY_MS) : undefined;
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [looking]);
  return useSyncExternalStore(subscribe, () => matches);
}

/** The address says which match it is (?match=...), so Back, reload and shared links all work. */
const inAddress = () => new URLSearchParams(location.search).get('match');

function last(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** For an address without a match: the one this fan watched last. */
let usual = (typeof localStorage === 'undefined' ? null : last()) ?? DEMO;

export const matchLink = (id: string, screen = 'live') => `?match=${encodeURIComponent(id)}#${screen}`;

export function watchMatch(id: string) {
  history.pushState(null, '', matchLink(id));
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Not remembered, but the address knows.
  }
  // Everything that follows the address has to look again, also those that wait for a new #screen.
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** The match that this fan watched last is gone, and they did not ask for it now: take another. */
export function fallBack(id: string) {
  usual = id;
  changed();
}

/** `asked`: it is in the address, so this is the one they want. */
export function useWatched(): { id: string; asked: boolean } {
  const wanted = useSyncExternalStore(
    (listener) => {
      window.addEventListener('hashchange', listener);
      window.addEventListener('popstate', listener);
      return () => {
        window.removeEventListener('hashchange', listener);
        window.removeEventListener('popstate', listener);
      };
    },
    inAddress,
  );
  const otherwise = useSyncExternalStore(subscribe, () => usual);
  return { id: wanted ?? otherwise, asked: wanted !== null };
}

/** The best match for somebody who did not ask for one: the demo, or else the first that is played. */
export const firstChoice = (list: MatchSummary[]) =>
  (list.find(({ id }) => id === DEMO) ?? list.find(({ status }) => status === 'live') ?? list[0])?.id;
