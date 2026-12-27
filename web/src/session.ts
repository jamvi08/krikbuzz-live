import { useSyncExternalStore } from 'react';

/** Who is signed in on this phone, and every request that needs to prove it. */

export interface User {
  id: string;
  email: string;
  name: string;
  /** A moderator runs the matches that the admin gave them, and an owner looks after a team. */
  role: 'fan' | 'owner' | 'moderator' | 'admin';
  /** They have shown that the email is theirs. Missing in what a phone saved long ago. */
  confirmed?: boolean;
}

interface Session {
  token: string;
  user: User;
}

const KEY = 'krikbuzz.session';

function load(): Session | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Session | null;
  } catch {
    return null; // storage is blocked or damaged: simply not signed in
  }
}

interface Account {
  user: User | null;
  /** True when the server stopped accepting the token, rather than the fan signing out. */
  expired: boolean;
}

let session = load();
let account: Account = { user: session?.user ?? null, expired: false };
const listeners = new Set<() => void>();

function change(next: Session | null, expired = false) {
  session = next;
  account = { user: next?.user ?? null, expired };
  for (const listener of listeners) listener();
}

function save(next: Session | null, expired = false) {
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Still signed in until the page is closed.
  }
  change(next, expired);
}

/** Signing in or out in one tab does the same in the others. */
function otherTab(event: StorageEvent) {
  if (event.key === KEY || event.key === null) change(load());
}

export function useAccount(): Account {
  return useSyncExternalStore(
    (listener) => {
      if (listeners.size === 0) window.addEventListener('storage', otherTab);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener('storage', otherTab);
      };
    },
    () => account,
    () => account,
  );
}

export const getAccount = () => account;

export class ApiError extends Error {
  /** The HTTP status, or 0 when there was no answer at all. */
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function ask(method: Method, path: string, body?: unknown): Promise<Response> {
  const token = session?.token;
  const file = body instanceof Blob;
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = file ? body.type || 'application/octet-stream' : 'application/json';

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : file ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(file ? 60_000 : 15_000),
    });
  } catch {
    throw new ApiError(0, 'No answer from the server. Check your connection and try again.');
  }
  if (res.ok) return res;
  const problem = (await res.json().catch(() => null)) as { error?: string } | null;
  if (res.status === 401 && token && token === session?.token) save(null, true);
  throw new ApiError(res.status, problem?.error ?? 'Something went wrong. Try again.');
}

/** Calls the API with the fan's token. Failures are ApiErrors with a message fit to show. A Blob is sent as it is. */
export async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const res = await ask(method, path, body);
  const data = (await res.json().catch(() => null)) as T | null;
  if (!data) throw new ApiError(res.status, 'Something went wrong. Try again.');
  return data;
}

/** For an answer that is not JSON. */
export const requestFile = (path: string) => ask('GET', path).then((res) => res.blob());

export async function signIn(email: string, password: string): Promise<User> {
  const next = await request<Session>('POST', '/api/auth/login', { email, password });
  save(next);
  return next.user;
}

/** `codeSent`: we have emailed them a code to confirm the address. */
export async function signUp(name: string, email: string, password: string): Promise<{ user: User; codeSent: boolean }> {
  const { codeSent = false, ...next } = await request<Session & { codeSent?: boolean }>('POST', '/api/auth/signup', { name, email, password });
  save(next);
  return { user: next.user, codeSent };
}

export const sendCode = () => request('POST', '/api/auth/confirm/send');

export async function confirmEmail(code: string) {
  const { user } = await request<{ user: User }>('POST', '/api/auth/confirm', { code });
  if (session) save({ ...session, user });
}

/** The server never says whether there is such an account. */
export const forgotPassword = (email: string) => request('POST', '/api/auth/forgot', { email });

export async function resetPassword(email: string, code: string, password: string): Promise<User> {
  const next = await request<Session>('POST', '/api/auth/reset', { email, code, password });
  save(next);
  return next.user;
}

export const signOut = () => save(null);

/** Asks the server whether the stored token still works, and for the latest name and role. */
export async function checkSession() {
  const token = session?.token;
  if (!token) return;
  try {
    const { user } = await request<{ user: User }>('GET', '/api/auth/me');
    if (session?.token === token) save({ token, user });
  } catch {
    // A refused token has already signed them out; anything else can wait.
  }
}
