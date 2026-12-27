import { useSyncExternalStore } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import { card } from '../../modules/livescore';
import { socketUrl } from '../config.ts';
import { say } from '../ui/notice.ts';
import { match } from './match.ts';
import type { Board } from './store.ts';

/** The score on the lock screen. The phone keeps it up to date by itself while the app is closed. */

export const hasCard = card !== null;

let running = card !== null && card.url() !== null;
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

/** The same words as the server's, with how the match is doing. */
const snapshot = ({ match, state, play }: Board) => JSON.stringify({ type: 'snapshot', match, state, play });

export async function startCard() {
  const board = match.getBoard();
  if (!board.state) return say('Wait until the score is there');
  if (board.play?.phase === 'finished' || board.play?.phase === 'off') return say('This match is over');
  if (Platform.OS === 'android' && Platform.Version >= 33) {
    const answer = await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS');
    if (answer !== 'granted') return say("Allow notifications for this app in the phone's settings first");
  }
  await start(match.getBoard());
  say('The score is on your lock screen');
}

const start = (board: Board) => card?.start(socketUrl(board.id, null), snapshot(board));

export const stopCard = () => void card?.stop();

/** While the app is open, the card hears about every ball from here, and goes along to another match. Returns how to stop. */
export function feedCard() {
  let fed: Pick<Board, 'state' | 'play'> = { state: null, play: null };
  return match.subscribe(() => {
    const board = match.getBoard();
    if (!running || !board.linked || !board.state || (board.state === fed.state && board.play === fed.play)) return;
    fed = board;
    if (card?.url() === socketUrl(board.id, null)) void card.feed(snapshot(board));
    else void start(board);
  });
}
