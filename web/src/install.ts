import { useSyncExternalStore } from 'react';

/**
 * The ways from the website to an icon on the phone: our app for Android and iPhone, or this
 * page itself on the Home Screen. The phone app has none of this, so it never asks.
 */

/** Always the APK of the newest release. */
export const APK = 'https://github.com/jamvi08/krikbuzz-live/releases/latest/download/krikbuzz-live.apk';
/** The public link of our testers in TestFlight. While it is empty, nobody is offered the iPhone app. */
export const TESTFLIGHT: string = 'https://testflight.apple.com/join/cwrucZWC';

export type Device = 'android' | 'iphone' | 'computer';

export function deviceOf({ userAgent, maxTouchPoints }: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): Device {
  if (/Android/.test(userAgent)) return 'android';
  // An iPad says that it is a Mac, but no Mac has a touch screen.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'iphone';
  return 'computer';
}

/** Chrome and its relatives let a page ask for its own installation, but only once per event. */
interface InstallEvent extends Event {
  prompt: () => Promise<unknown>;
}

const KEY = 'krikbuzz.app';

function heard() {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

const inBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
/** Opened from its icon, without the bars of a browser. (`standalone` exists in Apple's browsers only.) */
export const installed =
  inBrowser && (window.matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true));

interface Install {
  /** They have not answered yet, so the live screen may ask. */
  ask: boolean;
  /** Opens the browser's own question, if it has one. */
  prompt: (() => void) | null;
}

let now: Install = { ask: inBrowser && !installed && !heard(), prompt: null };
const listeners = new Set<() => void>();
function change(next: Partial<Install>) {
  now = { ...now, ...next };
  for (const listener of listeners) listener();
}

/** They took one of the offers. The sheet stays open, because it says what comes next. */
export function remember() {
  try {
    localStorage.setItem(KEY, 'asked');
  } catch {
    // Storage is blocked: it holds until the page is closed.
  }
}

/** They answered: we do not ask again. The links stay on the Account page. */
export function stopAsking() {
  remember();
  change({ ask: false });
}

if (inBrowser) {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // we ask ourselves
    const prompt = () => {
      change({ prompt: null });
      void (event as InstallEvent).prompt();
    };
    change({ prompt });
  });
  window.addEventListener('appinstalled', stopAsking);
}

export const useInstall = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => now,
    () => now,
  );
