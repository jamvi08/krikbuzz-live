import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { plural } from '@web/scoring.ts';
import type { Ball, MatchInfo, MatchState, MatchStatus } from '@web/types.ts';
import { request } from '../account/account.ts';
import { Choice } from '../choice.ts';
import { socketUrl } from '../config.ts';
import { DEMO } from '../matches/words.ts';
import { say } from '../ui/notice.ts';
import { storage } from '../storage.ts';
import { keeper, loadMatch } from './saved.ts';
import { MatchStore, remember, shallow, type Board, type SavedMatch } from './store.ts';

const watched = new Choice('match', DEMO);

/** As many balls as a snapshot has. */
const RECENT = 30;

async function quick(matchId: string): Promise<SavedMatch> {
  const path = `/api/matches/${encodeURIComponent(matchId)}`;
  const { match, state, status } = await request<{ match: MatchInfo; state: MatchState; status: MatchStatus }>('GET', path);
  const { balls } = await request<{ balls: Ball[] }>('GET', `${path}/balls?since=${Math.max(0, state.seq - RECENT)}`);
  const { phase, startsAt, note, repeats } = status;
  const known = loadMatch(storage, matchId);
  return {
    match,
    state,
    play: { phase, startsAt, note, repeats },
    balls: balls.filter(({ seq }) => seq <= state.seq).reverse(),
    lines: known?.lines ?? new Map(),
    summary: known?.summary ?? null,
    lastResult: state.result ? { loop: state.loop, text: state.result } : (known?.lastResult ?? null),
  };
}

/** The match, wired to this phone. */
export const match = new MatchStore({ matchId: watched.get(), url: socketUrl, WebSocket, quick, saved: loadMatch(storage, watched.get()) });
const copy = keeper(storage);

/** From now on, everything in the app is about this match. */
export function watchMatch(id: string) {
  copy.leaving(match.getBoard());
  watched.set(id);
  match.watch(id, loadMatch(storage, id));
}

/**
 * When Android builds the screen again, for a new text size for example, the new one can be there
 * before the old one is gone. Only the last to leave closes the connection.
 */
let followers = 0;

/** One connection for the whole app, and none while it is in the background. Returns how to stop. */
export function follow() {
  followers++;
  const awake = AppState.addEventListener('change', (state) => {
    if (state === 'background') copy.leaving(match.getBoard());
    if (state !== 'inactive') match.setAwake(state === 'active');
  });
  const heard = ({ isConnected }: NetworkState) => match.setOnline(isConnected !== false);
  const network = addNetworkStateListener(heard);
  getNetworkStateAsync().then(heard, () => {}); // when in doubt, try
  let { caughtUp } = match.getBoard();
  const watch = match.subscribe(() => {
    const board = match.getBoard();
    copy.changed(board);
    if (board.caughtUp && board.caughtUp !== caughtUp) say(`Caught up on ${plural(board.caughtUp.count, 'missed ball')}`);
    caughtUp = board.caughtUp;
  });
  match.setAwake(AppState.currentState !== 'background');
  return () => {
    watch();
    awake.remove();
    network.remove();
    if (--followers === 0) match.setAwake(false);
  };
}

/**
 * Reads a small piece of what a store knows. The component is only drawn again when that piece says
 * something new. `select` is fixed until `on`, whatever else it depends on, changes.
 */
export function usePiece<S, T>(subscribe: (listener: () => void) => () => void, get: () => S, select: (from: S) => T, on?: unknown): T {
  const fresh = () => {
    const pick = remember(select, shallow);
    return { on, read: () => pick(get()) };
  };
  const [known, setKnown] = useState(fresh);
  let piece = known;
  if (!Object.is(known.on, on)) setKnown((piece = fresh()));
  return useSyncExternalStore(subscribe, piece.read);
}

/** Reads a small piece of the scoreboard. */
export const useBoard = <T>(select: (board: Board) => T, on?: unknown): T => usePiece(match.subscribe, match.getBoard, select, on);
