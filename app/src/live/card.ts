import { useSyncExternalStore } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import { card } from '../../modules/livescore';
import { socketUrl } from '../config.ts';
import { say } from '../ui/notice.ts';
import { match } from './match.ts';
import type { Board } from './store.ts';

/** The score on the lock screen. The phone keeps it up to date by itself while the app is closed. */

export const hasCard = card !== null;

let running = card?.isRunning() ?? false;
const listeners = new Set<() => void>();
card?.addListener('running', ({ on }) => {
  running = on;
  for (const listener of listeners) listener();
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useCard = () => useSyncExternalStore(subscribe, () => running);

/** The same words as the server's. */
const snapshot = ({ match, state }: Board) => JSON.stringify({ type: 'snapshot', match, state });

export async function startCard() {
  if (!match.getBoard().state) return say('Wait until the score is there');
  if (Platform.OS === 'android' && Platform.Version >= 33) {
    const answer = await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS');
    if (answer !== 'granted') return say("Allow notifications for this app in the phone's settings first");
  }
  await card?.start(socketUrl(null), snapshot(match.getBoard()));
  say('The score is on your lock screen');
}

export const stopCard = () => void card?.stop();

/** While the app is open, the card hears about every ball from here. Returns how to stop. */
export function feedCard() {
  let fed: Board['state'] = null;
  return match.subscribe(() => {
    const board = match.getBoard();
    if (!running || !board.linked || !board.state || board.state === fed) return;
    fed = board.state;
    void card?.feed(snapshot(board));
  });
}
