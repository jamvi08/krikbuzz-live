import { useSyncExternalStore } from 'react';

/**
 * Keeps an open page up to date. A phone can keep the app open for days, and would never see
 * a new version. So the page asks now and then whether there is one, and when the fan comes
 * back to it. The service worker stores the new version, and then the page has to load again:
 * by itself while nobody is looking, or when the fan taps Update.
 */

const EVERY = 5 * 60_000;

let ready = false;
const listeners = new Set<() => void>();

/** Not while there is something typed: that would be lost. */
const typing = () =>
  [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type=radio], [type=checkbox])')].some(({ value }) => value !== '');

export function keepFresh(workers = navigator.serviceWorker as ServiceWorkerContainer | undefined, reload = () => location.reload()) {
  if (!workers) return; // browsers only have it over HTTPS and on localhost
  // On the very first visit a service worker takes over too, but the page is as new as it is.
  let first = workers.controller === null;
  workers.addEventListener('controllerchange', () => {
    if (first) return void (first = false);
    ready = true;
    if (document.hidden && !typing()) return reload();
    for (const listener of listeners) listener();
  });
  workers.register('/sw.js').then(
    (registration) => {
      const look = () => void registration.update().catch(() => {}); // no network: next time
      setInterval(look, EVERY);
      document.addEventListener('visibilitychange', () => {
        if (ready && !typing()) reload();
        else if (!document.hidden) look();
      });
    },
    (err: unknown) => console.warn('No offline copy and no alerts:', err),
  );
}

/** True when a newer version is on this phone, and only has to be loaded. */
export const useNewVersion = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => ready,
    () => false,
  );
