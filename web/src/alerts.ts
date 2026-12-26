import { useEffect, useState } from 'react';
import { ApiError, request, type User } from './session.ts';

/**
 * Wicket alerts on this phone. The browser gives us an address where its maker takes
 * messages for this phone, and our server sends every wicket there.
 */

export type AlertState =
  | 'unavailable'
  /** An iPhone only allows alerts from pages on its Home Screen. */
  | 'install'
  | 'blocked'
  | 'off'
  | 'on';

export interface Alerts {
  state: AlertState;
  busy: boolean;
  problem: string;
  toggle: () => Promise<void>;
}

const supported =
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const onHomeScreenOnly =
  !supported && typeof window !== 'undefined' && window.isSecureContext && 'standalone' in navigator && !navigator.standalone;

/** The server pauses alerts an hour after we last told it that the app is open. */
const TELL_EVERY_MS = 10 * 60_000;

const pushManager = async () => (await navigator.serviceWorker.ready).pushManager;

async function subscribe(path: string, key: string) {
  const push = await pushManager();
  const ask = () => push.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const subscription = await ask().catch(async (err: unknown) => {
    // The usual reason: the server has a new key, and the phone still trusts the old one.
    const old = await push.getSubscription();
    if (!old) throw err;
    await old.unsubscribe();
    return ask();
  });
  await request('POST', path, subscription);
}

async function unsubscribe(path: string) {
  const subscription = await (await pushManager()).getSubscription();
  if (!subscription) return;
  // If the server cannot be reached it learns this from the first alert that is refused.
  await request('DELETE', path, { endpoint: subscription.endpoint }).catch(() => {});
  await subscription.unsubscribe();
}

export function useAlerts(matchId: string | undefined, user: User | null): Alerts {
  const [key, setKey] = useState<string | null>(null);
  const [state, setState] = useState<AlertState>(onHomeScreenOnly ? 'install' : 'unavailable');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const path = `/api/matches/${matchId}/alerts`;

  useEffect(() => {
    if (!matchId || !supported) return;
    const find = async () => {
      const { key } = await request<{ key: string }>('GET', path);
      const known = await (await pushManager()).getSubscription();
      setKey(key);
      setState(Notification.permission === 'denied' ? 'blocked' : known ? 'on' : 'off');
    };
    find().catch(() => {}); // no alerts on this server, or no way to reach it: then there is nothing to offer
  }, [matchId, path]);

  const signedIn = user !== null;
  useEffect(() => {
    if (state !== 'on' || !signedIn || !key) return;
    let last = 0;
    const tell = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < TELL_EVERY_MS) return;
      last = Date.now();
      subscribe(path, key).catch(() => (last = 0));
    };
    tell();
    const timer = setInterval(tell, 60_000);
    document.addEventListener('visibilitychange', tell);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tell);
    };
  }, [state, signedIn, key, path]);

  const toggle = async () => {
    if (busy || !key) return;
    setBusy(true);
    setProblem('');
    try {
      if (state === 'on') {
        await unsubscribe(path);
        setState('off');
      } else if ((await Notification.requestPermission()) === 'granted') {
        await subscribe(path, key);
        setState('on');
      } else if (Notification.permission === 'denied') {
        setState('blocked');
      } else {
        setProblem('Your browser needs your permission to show alerts.');
      }
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'This browser did not turn on alerts. Check its notification settings.');
      if (state === 'off') await unsubscribe(path).catch(() => {});
    }
    setBusy(false);
  };
  return { state, busy, problem, toggle };
}
