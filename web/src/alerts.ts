import { useEffect, useState } from 'react';
import { ApiError, request, type User } from './session.ts';

/**
 * The matches on this phone's lock screen. The browser gives us an address where its maker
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

/** The browser knows whether notifications are on, but not which ones: we remember that, for every match. */
const KEY = 'krikbuzz.alerts';
type Levels = Record<string, Exclude<Level, 'off'>>;
/**
 * On Android a new score quietly takes the place of the last. An iPhone pops each one up as
 * a new notification, so there we only offer the wickets.
 * (`standalone` exists in Apple's browsers only.)
 */
export const popsUp = () => typeof navigator !== 'undefined' && 'standalone' in navigator;

export function remembered(): Levels {
  try {
    const stored = localStorage.getItem(KEY) ?? '{}';
    // One word is from when there was only one match.
    const levels = stored.startsWith('{') ? (JSON.parse(stored) as Levels) : { demo: stored as Levels[string] };
    return popsUp() ? Object.fromEntries(Object.keys(levels).map((id) => [id, 'wickets' as const])) : levels;
  } catch {
    return {};
  }
}

function remember(levels: Levels) {
  try {
    localStorage.setItem(KEY, JSON.stringify(levels));
  } catch {
    // Storage is blocked: it holds until the page is closed.
  }
}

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

/** `last`: no other match needs the notifications of this browser. */
async function unsubscribe(path: string, last: boolean) {
  const subscription = await (await pushManager()).getSubscription();
  if (!subscription) return;
  // If the server cannot be reached it learns this from the first alert that is refused.
  await request('DELETE', path, { endpoint: subscription.endpoint }).catch(() => {});
  if (last) await subscription.unsubscribe();
}

const pathOf = (matchId: string) => `/api/matches/${matchId}/alerts`;

export function useAlerts(matchId: string | undefined, user: User | null): Alerts {
  const [key, setKey] = useState<string | null>(null);
  const [state, setState] = useState<Alerts['state']>(onHomeScreenOnly ? 'install' : 'unavailable');
  /** Of every match, because their alerts all come to this phone. */
  const [levels, setLevels] = useState<Levels>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const level = (matchId && levels[matchId]) || 'off';

  useEffect(() => {
    if (!matchId || !supported) return;
    const find = async () => {
      const { key } = await request<{ key: string }>('GET', pathOf(matchId));
      const known = await (await pushManager()).getSubscription();
      setKey(key);
      setLevels(known ? remembered() : {});
      setState(Notification.permission === 'denied' ? 'blocked' : 'ready');
    };
    find().catch(() => {}); // no alerts on this server, or no way to reach it: then there is nothing to offer
  }, [matchId]);

  const change = (next: Levels) => {
    remember(next);
    setLevels(next);
  };

  const signedIn = user !== null;
  useEffect(() => {
    if (state !== 'ready' || !signedIn || !key) return;
    let last = 0;
    const tell = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < TELL_EVERY_MS) return;
      last = Date.now();
      for (const [id, wants] of Object.entries(levels)) {
        subscribe(pathOf(id), key, wants).catch((err: unknown) => {
          if (err instanceof ApiError && err.status === 404) {
            const { [id]: _, ...rest } = levels; // that match is gone
            change(rest);
          } else last = 0;
        });
      }
    };
    tell();
    const timer = setInterval(tell, 60_000);
    document.addEventListener('visibilitychange', tell);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tell);
    };
  }, [state, levels, signedIn, key]);

  const choose = async (next: Level) => {
    if (busy || !key || !matchId || next === level) return;
    const path = pathOf(matchId);
    const { [matchId]: _, ...others } = levels;
    const last = Object.keys(others).length === 0;
    setBusy(true);
    setProblem('');
    try {
      if (next === 'off') {
        await unsubscribe(path, last);
        change(others);
      } else if ((await Notification.requestPermission()) === 'granted') {
        await subscribe(path, key, next);
        change({ ...others, [matchId]: next });
      } else if (Notification.permission === 'denied') {
        setState('blocked');
      } else {
        setProblem('Your browser needs your permission to show notifications.');
      }
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'This browser did not turn this on. Check its notification settings.');
      if (level === 'off') await unsubscribe(path, last).catch(() => {});
    }
    setBusy(false);
  };
  return { state, level, busy, problem, choose };
}
