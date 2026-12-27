import { useEffect, useState } from 'react';
import { ApiError, request, type User } from './session.ts';

/**
 * The match on this phone's lock screen. The browser gives us an address where its maker
 * takes messages for this phone, and our server sends every wicket there, or every over too.
 */

/** What this phone is told about. */
export type Level = 'off' | 'wickets' | 'overs';

export interface Alerts {
  /** `install`: an iPhone only allows notifications from pages on its Home Screen. */
  state: 'unavailable' | 'install' | 'blocked' | 'ready';
  level: Level;
  busy: boolean;
  problem: string;
  choose: (level: Level) => Promise<void>;
}

/** The browser knows whether notifications are on, but not which ones. */
const KEY = 'krikbuzz.alerts';
/**
 * On Android a new score quietly takes the place of the last. An iPhone pops each one up as
 * a new notification, so there we only offer the wickets.
 * (`standalone` exists in Apple's browsers only.)
 */
export const popsUp = () => typeof navigator !== 'undefined' && 'standalone' in navigator;

/** Phones that turned alerts on before there was a choice get the score too, if it can stay quiet. */
export const remembered = (): Level => {
  if (popsUp()) return 'wickets';
  try {
    return localStorage.getItem(KEY) === 'wickets' ? 'wickets' : 'overs';
  } catch {
    return 'wickets';
  }
};
const remember = (level: Level) => {
  try {
    localStorage.setItem(KEY, level);
  } catch {
    // Storage is blocked: after a reload this phone goes back to wickets only.
  }
};

const supported =
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const onHomeScreenOnly =
  !supported && typeof window !== 'undefined' && window.isSecureContext && 'standalone' in navigator && !navigator.standalone;

/** The server pauses alerts an hour after we last told it that the app is open. */
const TELL_EVERY_MS = 10 * 60_000;

const pushManager = async () => (await navigator.serviceWorker.ready).pushManager;

export async function subscribe(path: string, key: string, level: Level) {
  const push = await pushManager();
  const ask = () => push.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const subscription = await ask().catch(async (err: unknown) => {
    // The usual reason: the server has a new key, and the phone still trusts the old one.
    const old = await push.getSubscription();
    if (!old) throw err;
    await old.unsubscribe();
    return ask();
  });
  await request('POST', path, { ...subscription.toJSON(), overs: level === 'overs' });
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
  const [state, setState] = useState<Alerts['state']>(onHomeScreenOnly ? 'install' : 'unavailable');
  const [level, setLevel] = useState<Level>('off');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const path = `/api/matches/${matchId}/alerts`;

  useEffect(() => {
    if (!matchId || !supported) return;
    const find = async () => {
      const { key } = await request<{ key: string }>('GET', path);
      const known = await (await pushManager()).getSubscription();
      setKey(key);
      setLevel(known ? remembered() : 'off');
      setState(Notification.permission === 'denied' ? 'blocked' : 'ready');
    };
    find().catch(() => {}); // no alerts on this server, or no way to reach it: then there is nothing to offer
  }, [matchId, path]);

  const signedIn = user !== null;
  useEffect(() => {
    if (state !== 'ready' || level === 'off' || !signedIn || !key) return;
    let last = 0;
    const tell = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < TELL_EVERY_MS) return;
      last = Date.now();
      subscribe(path, key, level).catch(() => (last = 0));
    };
    tell();
    const timer = setInterval(tell, 60_000);
    document.addEventListener('visibilitychange', tell);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tell);
    };
  }, [state, level, signedIn, key, path]);

  const choose = async (next: Level) => {
    if (busy || !key || next === level) return;
    setBusy(true);
    setProblem('');
    try {
      if (next === 'off') {
        await unsubscribe(path);
        setLevel('off');
      } else if ((await Notification.requestPermission()) === 'granted') {
        await subscribe(path, key, next);
        remember(next);
        setLevel(next);
      } else if (Notification.permission === 'denied') {
        setState('blocked');
      } else {
        setProblem('Your browser needs your permission to show notifications.');
      }
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'This browser did not turn this on. Check its notification settings.');
      if (level === 'off') await unsubscribe(path).catch(() => {});
    }
    setBusy(false);
  };
  return { state, level, busy, problem, choose };
}
