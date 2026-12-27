import { useSyncExternalStore } from 'react';

/** One short message above the tabs that goes away by itself. Can be called from anywhere. */

const SHOWN_MS = 5000;

let text = '';
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function show(next: string) {
  text = next;
  for (const listener of listeners) listener();
}

export function say(message: string) {
  clearTimeout(timer);
  show(message);
  timer = setTimeout(() => show(''), SHOWN_MS);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useNotice = () => useSyncExternalStore(subscribe, () => text);
