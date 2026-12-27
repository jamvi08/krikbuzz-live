import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { plural } from '@web/scoring.ts';
import { socketUrl } from '../config.ts';
import { say } from '../ui/notice.ts';
import { storage } from '../storage.ts';
import { keeper, loadMatch } from './saved.ts';
import { MatchStore, remember, shallow, type Board } from './store.ts';

/** The match, wired to this phone. */
export const match = new MatchStore({ url: socketUrl, WebSocket, saved: loadMatch(storage) });
const copy = keeper(storage);

/** One connection for the whole app, and none while it is in the background. Returns how to stop. */
export function follow() {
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
    match.setAwake(false);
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
