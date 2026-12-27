import type { Board, SavedMatch } from './store.ts';

/** The last scoreboard this phone saw, for the first moment and for when there is no network. */

export interface Drawer {
  getString: (key: string) => string | undefined;
  set: (key: string, value: string) => void;
}

const KEY = 'scorecard.1'; // count up when what is saved changes shape
const KEEP_BALLS = 60;
const SAVE_EVERY_MS = 10_000;

export function saveMatch(drawer: Drawer, { match, state, balls, lines, summary, lastResult }: Board) {
  if (!match || !state) return;
  const recent = balls.slice(0, KEEP_BALLS);
  const told = recent.flatMap(({ seq }) => (lines.has(seq) ? [[seq, lines.get(seq)]] : []));
  drawer.set(KEY, JSON.stringify({ match, state, balls: recent, lines: told, summary, lastResult }));
}

export function loadMatch(drawer: Drawer): SavedMatch | null {
  try {
    const saved = JSON.parse(drawer.getString(KEY) ?? 'null');
    return saved && { ...saved, lines: new Map(saved.lines) };
  } catch {
    return null; // damaged: there is just no copy
  }
}

/**
 * Keeps the copy fresh. It uses no timer: a ball that arrives long enough after the last copy
 * makes the next one. `leaving` is for when the app goes to the background, because Android can
 * end it at any moment after that.
 */
export function keeper(drawer: Drawer, now = Date.now) {
  let saved: Board['state'] = null;
  let at = now();
  const save = (board: Board) => {
    if (board.saved || !board.state || board.state === saved) return;
    saved = board.state;
    at = now();
    saveMatch(drawer, board);
  };
  return {
    changed: (board: Board) => void (now() - at >= SAVE_EVERY_MS && save(board)),
    leaving: save,
  };
}
