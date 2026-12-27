import { expect, it, vi } from 'vitest';
import { ApiError, complaint, isCode, Session, type User } from '@/account/session.ts';

const asha: User = { id: '1', email: 'asha@example.com', name: 'Asha', role: 'fan', confirmed: false };

const slot = (value: string | null = null) => ({ value, reads: 0, read() { this.reads++; return this.value; }, write(next: string | null) { this.value = next; } });
const answer = (status: number, body: unknown) => vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));

function open(fetch: ReturnType<typeof answer>, token = slot(), user = slot()) {
  const bound = (s: ReturnType<typeof slot>) => ({ read: () => s.read(), write: (v: string | null) => s.write(v) });
  return { session: new Session({ api: 'http://test', token: bound(token), user: bound(user), fetch }), token, user };
}

it('signs in, remembers it, and sends the token along', async () => {
  const fetch = answer(200, { token: 'abc', user: asha });
  const { session, token, user } = open(fetch);
  await session.signIn('asha@example.com', 'secret1');
  expect(session.getAccount()).toEqual({ user: asha, expired: false });
  expect(token.value).toBe('abc');
  expect(JSON.parse(user.value!)).toEqual(asha);

  await session.check();
  const [url, init] = fetch.mock.lastCall!;
  expect(url).toBe('http://test/api/auth/me');
  expect(init!.headers).toMatchObject({ Authorization: 'Bearer abc' });
});

it('shows who is signed in without opening the encrypted store', () => {
  const { session, token } = open(answer(200, {}), slot('abc'), slot(JSON.stringify(asha)));
  expect(session.getAccount().user).toEqual(asha);
  expect(token.reads).toBe(0);
});

it('signs out when the server refuses the token, and says why', async () => {
  const { session, token } = open(answer(401, { error: 'Sign in first.' }), slot('old'), slot(JSON.stringify(asha)));
  await expect(session.request('GET', '/x')).rejects.toMatchObject({ status: 401, message: 'Sign in first.' });
  expect(session.getAccount()).toEqual({ user: null, expired: true });
  expect(token.value).toBeNull();
});

it('keeps the fan signed in when the server cannot be reached', async () => {
  const fetch = vi.fn(async () => Promise.reject(new TypeError('no network'))) as unknown as ReturnType<typeof answer>;
  const { session } = open(fetch, slot('abc'), slot(JSON.stringify(asha)));
  await session.check();
  expect(session.getAccount().user).toEqual(asha);
  await expect(session.request('GET', '/x')).rejects.toBeInstanceOf(ApiError);
});

it('asks for a new sign-in when only the encrypted part is gone', async () => {
  const { session } = open(answer(200, {}), slot(null), slot(JSON.stringify(asha)));
  await session.check();
  expect(session.getAccount()).toEqual({ user: null, expired: true });
});

it('finds mistakes before sending', () => {
  expect(complaint({ email: '', password: '' })).toMatchObject({ field: 'email' });
  expect(complaint({ email: 'asha@', password: 'x' })).toMatchObject({ field: 'email' });
  expect(complaint({ email: 'asha@example.com', password: 'x' })).toBeNull(); // old passwords are the server's business
  expect(complaint({ name: 'Asha', email: 'asha@example.com', password: 'short' })).toMatchObject({ field: 'password' });
  expect([isCode('123 456'), isCode('12345')]).toEqual([true, false]);
});
