import type { MatchSummary } from '@web/types.ts';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { request } from '../account/account.ts';
import { Choice } from '../choice.ts';
import { match, useBoard, watchMatch } from '../live/match.ts';
import type { Board } from '../live/store.ts';
import { firstChoice } from './words.ts';

/** All the matches there are. */

interface Matches {
  /** Null until the server has sent them. */
  list: MatchSummary[] | null;
  /** The last try did not work. */
  failed: boolean;
}

let matches: Matches = { list: null, failed: false };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** How many there were the last time, so that the way to the others is there from the first moment on. */
const many = new Choice('matches', 0);
export const useMany = many.useValue;

export const useMatches = () => useSyncExternalStore(subscribe, () => matches);

/** The fan chose their match since they opened the app. */
let asked = false;

export async function refreshMatches() {
  try {
    const { matches: list } = await request<{ matches: MatchSummary[] }>('GET', '/api/matches');
    matches = { list, failed: false };
    many.set(list.length);
    // They only opened the app, and the match from last time is not there any more: take another.
    const board = match.getBoard();
    const other = firstChoice(list);
    if (!asked && other && unheard(board) && !list.some(({ id }) => id === board.id)) watchMatch(other);
  } catch {
    matches = { ...matches, failed: true };
  }
  for (const listener of listeners) listener();
}

export function pickMatch(id: string) {
  asked = true;
  watchMatch(id);
}

const unheard = ({ play, saved }: Board) => saved || !play;

/** The match that the app follows is not shown (any more): the server says so, or it is not in the list. */
export function useOff() {
  const { list } = useMatches();
  const { id, off, silent } = useBoard((board) => ({ id: board.id, off: board.play?.phase === 'off', silent: unheard(board) }));
  return off || (silent && list !== null && !list.some((one) => one.id === id));
}

/**
 * The list comes on opening the app and on coming back to it. It also comes when the match has
 * started, ended or was taken off, or cannot be reached, because then the list may know more.
 * Returns how to stop.
 */
export function followMatches() {
  void refreshMatches();
  let timer: ReturnType<typeof setTimeout>;
  let { id, play, failures } = match.getBoard();
  const board = match.subscribe(() => {
    const now = match.getBoard();
    const news = now.id === id && ((play && now.play?.phase !== play.phase) || (now.failures === 1 && failures === 0));
    ({ id, play, failures } = now);
    if (!news) return;
    clearTimeout(timer);
    timer = setTimeout(refreshMatches, Math.random() * 3000); // not every phone at the same moment
  });
  const back = AppState.addEventListener('change', (state) => state === 'active' && void refreshMatches());
  return () => {
    clearTimeout(timer);
    board();
    back.remove();
  };
}
