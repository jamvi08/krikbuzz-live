import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { API } from '../config.ts';
import { storage } from '../storage.ts';
import { Session } from './session.ts';

const TOKEN = 'token';
const USER = 'user';

/** The login of this phone. The token lies in Android's encrypted store. */
export const session = new Session({
  api: API,
  token: {
    read: () => {
      try {
        return SecureStore.getItem(TOKEN);
      } catch {
        return null; // the key to it is gone: sign in again
      }
    },
    write: (token) => {
      if (token) SecureStore.setItem(TOKEN, token);
      else void SecureStore.deleteItemAsync(TOKEN).catch(() => {});
    },
  },
  user: {
    read: () => storage.getString(USER) ?? null,
    write: (user) => void (user ? storage.set(USER, user) : storage.remove(USER)),
  },
});

export const { request } = session;

export const useAccount = () => useSyncExternalStore(session.subscribe, session.getAccount);
