import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { admin, startServer } from './server.ts';

/** Signing in and out on a phone, against the real Go server. */

let server: Awaited<ReturnType<typeof startServer>>;
const storage = new Map<string, string>();

beforeAll(async () => {
  server = await startServer();
  const realFetch = fetch;
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => realFetch(server.http + path, init));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
}, 60_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await server?.stop();
});
beforeEach(() => storage.clear());

/** Opens the app afresh, as a reload would. */
async function open() {
  vi.resetModules();
  return import('../src/session.ts');
}

it('stays signed in across a reload, and signs out', async () => {
  const first = await open();
  expect(first.getAccount().user).toBeNull();
  await first.signUp('Meera', 'meera@example.com', 'secret1');
  expect(first.getAccount().user).toMatchObject({ name: 'Meera', role: 'fan' });

  const second = await open();
  await second.checkSession();
  expect(second.getAccount().user).toMatchObject({ name: 'Meera', email: 'meera@example.com' });
  second.signOut();
  expect((await open()).getAccount()).toEqual({ user: null, expired: false });
});

it('shows the reason when signing in or up is refused', async () => {
  const { signUp } = await open();
  await signUp('Arjun', 'arjun@example.com', 'secret1').then(() => storage.clear());
  const fresh = await open();
  await expect(fresh.signIn('arjun@example.com', 'wrong')).rejects.toMatchObject({ status: 401, message: 'Wrong email or password.' });
  await expect(fresh.signUp('Arjun', 'arjun@example.com', 'secret1')).rejects.toMatchObject({ status: 409 });
  expect(fresh.getAccount()).toEqual({ user: null, expired: false });
});

it('signs the fan out when the server no longer accepts the token', async () => {
  storage.set('krikbuzz.session', JSON.stringify({ token: 'old', user: { id: '1', email: 'a@b.c', name: 'Old', role: 'admin' } }));
  const { checkSession, getAccount } = await open();
  expect(getAccount().user?.name).toBe('Old');
  await checkSession();
  expect(getAccount()).toEqual({ user: null, expired: true });
  expect(storage.size).toBe(0);
});

it('keeps the fan signed in when there is only no connection', async () => {
  const { signIn, checkSession, request, getAccount } = await open();
  await signIn(admin.email, admin.password);
  const working = fetch;
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
  await checkSession();
  await expect(request('GET', '/api/auth/me')).rejects.toMatchObject({ status: 0, message: /connection/ });
  vi.stubGlobal('fetch', working);
  expect(getAccount().user?.role).toBe('admin');
});

it('survives damaged storage', async () => {
  storage.set('krikbuzz.session', '{not json');
  expect((await open()).getAccount().user).toBeNull();
});
