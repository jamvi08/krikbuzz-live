import { useSyncExternalStore } from 'react';
import { storage } from './storage.ts';

/** Something this phone remembers for the fan, such as their team. */
export class Choice<T> {
  private value: T;
  private listeners = new Set<() => void>();

  constructor(
    private key: string,
    start: T,
  ) {
    const kept = storage.getString(key);
    this.value = kept === undefined ? start : (JSON.parse(kept) as T);
  }

  get = () => this.value;

  set = (next: T) => {
    if (next === this.value) return;
    this.value = next;
    storage.set(this.key, JSON.stringify(next));
    for (const listener of this.listeners) listener();
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  useValue = () => useSyncExternalStore(this.subscribe, this.get);
}
