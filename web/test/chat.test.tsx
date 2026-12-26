import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ChatScreen } from '../src/ChatScreen.tsx';
import { LiveMatch, type LiveView } from '../src/live.ts';
import type { User } from '../src/session.ts';
import type { ChatMessage, MatchInfo } from '../src/types.ts';
import { startServer, until } from './server.ts';

const user: User = { id: 'me', email: 'meera@example.com', name: 'Meera', role: 'fan' };
const message = (id: number, userId = 'x', text = `message ${id}`): ChatMessage => ({
  type: 'chat', id, matchId: 'demo', userId, name: `Fan ${userId}`, text, ts: '2026-12-26T10:00:00.000Z',
});
const markup = (view: Partial<LiveView>, who: User | null = user) =>
  renderToStaticMarkup(<ChatScreen view={{ failures: 0, match: { id: 'demo' } as MatchInfo, ...view } as LiveView} retry={() => {}} user={who} onSent={() => {}} />);

it('covers loading, no connection, empty, signed out and a conversation', () => {
  expect(markup({ chat: null })).toContain('Loading the chat');
  expect(markup({ chat: null, failures: 3 })).toContain('We can’t reach the chat');
  expect(markup({ chat: [] })).toContain('No messages yet');
  const out = markup({ chat: [message(1)] }, null);
  expect(out).toContain('message 1');
  expect(out).toContain('Sign in to chat');
  expect(out).not.toContain('<input');
  const page = markup({ chat: [message(1), message(2, 'me', '<b>4 & 6</b>')] });
  expect(page).toContain('Fan x');
  expect(page).toMatch(/msg--you.*You/);
  expect(page).toContain('&lt;b&gt;4 &amp; 6&lt;/b&gt;'); // shown as typed, never run
});

/** A connection that says whatever the test wants. */
function scripted() {
  const live = new LiveMatch({
    url: () => 'ws://none',
    WebSocket: class { onmessage = null; onclose = null; constructor() { socket = this as unknown as WebSocket; } close() {} } as unknown as typeof WebSocket,
  });
  let socket: WebSocket;
  live.start();
  return { live, say: (m: object) => socket.onmessage!({ data: JSON.stringify(m) } as MessageEvent), ids: () => live.getView().chat?.map((m) => m.id) };
}

it('keeps the conversation in order, without gaps or repeats', () => {
  const { live, say, ids } = scripted();
  try {
    expect(ids()).toBeUndefined();
    say({ type: 'chat-history', messages: [message(3), message(4)] });
    live.hear(message(7, 'me')); // our own, before the live feed has caught up
    say(message(6));
    say(message(7, 'me'));
    expect(ids()).toEqual([3, 4, 6, 7]);
    // Back after a short break: what we had joins up with what we get.
    say({ type: 'chat-history', messages: [message(6), message(7), message(9)] });
    expect(ids()).toEqual([3, 4, 6, 7, 9]);
    // Back after a long one: there is a hole, so start again rather than hide it.
    say({ type: 'chat-history', messages: [message(80), message(81)] });
    expect(ids()).toEqual([80, 81]);
    for (let id = 100; id < 400; id++) say(message(id));
    expect(ids()).toHaveLength(200);
    expect(ids()!.at(-1)).toBe(399);
  } finally {
    live.stop();
  }
});

let server: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  server = await startServer();
}, 60_000);
afterAll(() => server?.stop());

it('carries a message from one phone to another through the real server', async () => {
  const phones = [0, 1].map(() => new LiveMatch({ url: (since) => server.ws + (since === null ? '' : `&since=${since}`) }));
  phones.forEach((phone) => phone.start());
  try {
    await until(() => phones.every((phone) => phone.getView().chat !== null));
    const post = async (path: string, body: unknown, token = '') =>
      (await fetch(server.http + path, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: `Bearer ${token}` } })).json();
    const { token } = await post('/api/auth/signup', { email: 'chat@example.com', password: 'secret1', name: 'Zoya' });
    const sent = await post('/api/matches/demo/chat', { text: 'What a six! 🏏' }, token);
    expect(sent.message).toMatchObject({ name: 'Zoya', text: 'What a six! 🏏' });
    await until(() => phones.every((phone) => phone.getView().chat!.length === 1));
    for (const phone of phones) expect(phone.getView().chat).toEqual([sent.message]);
  } finally {
    phones.forEach((phone) => phone.stop());
  }
});
