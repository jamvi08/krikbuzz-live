import { useEffect, useRef, useState } from 'react';
import type { LiveView } from './live.ts';
import type { MatchInfo, MatchState } from './types.ts';

/** The last scoreboard this phone saw, for when there is no network. */

export interface SavedMatch extends Pick<LiveView, 'balls' | 'lines' | 'summary' | 'lastResult'> {
  match: MatchInfo;
  state: MatchState;
}

const KEY = 'krikbuzz.scorecard.1'; // count up when what is saved changes shape
const KEEP_BALLS = 60;
const SAVE_EVERY_MS = 10_000;
/** How long to look for the live match before showing the saved one. */
const PATIENCE_MS = 1500;

export function saveMatch({ match, state, balls, lines, summary, lastResult }: LiveView) {
  if (!match || !state) return;
  const recent = balls.slice(0, KEEP_BALLS);
  const told = recent.flatMap(({ seq }) => (lines.has(seq) ? [[seq, lines.get(seq)]] : []));
  try {
    localStorage.setItem(KEY, JSON.stringify({ match, state, balls: recent, lines: told, summary, lastResult }));
  } catch {
    // Storage is blocked or full: there is just no copy.
  }
}

export function loadMatch(): SavedMatch | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return saved && { ...saved, lines: new Map(saved.lines) };
  } catch {
    return null;
  }
}

/** Keeps the copy fresh, and returns the one from last time if the live match does not come. */
export function useSavedMatch(view: LiveView): SavedMatch | null {
  const [old] = useState(loadMatch);
  const [waited, setWaited] = useState(false);
  const latest = useRef(view);
  latest.current = view;

  useEffect(() => {
    let saved: LiveView | null = null;
    const save = () => {
      if (latest.current === saved) return;
      saved = latest.current;
      saveMatch(saved);
    };
    // A phone can end the app at any moment after it leaves the screen, without saying so.
    const leaving = () => document.visibilityState === 'hidden' && save();
    const patience = setTimeout(() => setWaited(true), PATIENCE_MS);
    const timer = setInterval(save, SAVE_EVERY_MS);
    document.addEventListener('visibilitychange', leaving);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(patience);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', leaving);
      window.removeEventListener('pagehide', save);
    };
  }, []);

  return !view.state && (waited || view.failures > 0) ? old : null;
}
