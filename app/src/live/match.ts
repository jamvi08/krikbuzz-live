import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { plural } from '@web/scoring.ts';
import { Choice } from '../choice.ts';
import { socketUrl } from '../config.ts';
import { DEMO } from '../matches/words.ts';
import { say } from '../ui/notice.ts';
import { storage } from '../storage.ts';
import { keeper, loadMatch } from './saved.ts';
import { MatchStore, remember, shallow, type Board } from './store.ts';

const watched = new Choice('match', DEMO);

/** The match, wired to this phone. */
export const match = new MatchStore({ matchId: watched.get(), url: socketUrl, WebSocket, saved: loadMatch(storage, watched.get()) });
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
 * Reads a small piece of the scoreboard. The component is only drawn again when that piece says
 * something new. `select` is fixed when the component appears.
 */
export function useBoard<T>(select: (board: Board) => T): T {
  const [read] = useState(() => {
    const pick = remember(select, shallow);
    return () => pick(match.getBoard());
  });
  return useSyncExternalStore(match.subscribe, read);
}
