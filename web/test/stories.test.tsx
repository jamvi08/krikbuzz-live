import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { AskScreen } from '../src/AskScreen.tsx';
import { LiveMatch, type LiveView } from '../src/live.ts';
import { LiveScreen } from '../src/LiveScreen.tsx';
import type { Question } from '../src/questions.ts';
import { describeBall } from '../src/scoring.ts';
import type { User } from '../src/session.ts';
import type { Ball, CommentaryLine, InningsSummary, MatchInfo, MatchState } from '../src/types.ts';
import { playInGo } from './matches.ts';
import { startServer, until } from './server.ts';

/** Commentary, innings summaries and Ask the match. */

const line = (seq: number, text = `line ${seq}`): CommentaryLine => ({ type: 'commentary', matchId: 'demo', seq, text, live: false });
const summary = (loop: number, innings: 1 | 2, by: 'ai' | 'code' = 'ai'): InningsSummary => ({
  type: 'summary', matchId: 'demo', seq: loop * 100 + innings, loop, innings, team: 'Konkan Kraits', score: '180/5 in 20 overs',
  text: 'Konkan Kraits made 180/5.', highlights: ['One.', 'Two.', 'Three.'], by,
});

let match: MatchInfo, state: MatchState, balls: Ball[] = [];
beforeAll(async () => {
  for await (const step of playInGo()) {
    ({ match } = step);
    state = step.state!;
    balls = [step.ball, ...balls];
    if (balls.length === 9) break;
  }
}, 60_000);

const live = (view: Partial<LiveView>) =>
  renderToStaticMarkup(
    <LiveScreen
      view={{ status: 'live', match, state, play: null, balls, lines: new Map(), summary: null, caughtUp: null, lastResult: null, leaderboard: null, fives: null, chat: null, failures: 0, ...view }}
      retry={() => {}}
    />,
  );

it('shows the line for a ball once there is one, and plain words until then', () => {
  const [last, before] = balls as [Ball, Ball];
  const page = live({ lines: new Map([[before.seq, 'Tucked away for one & no more.']]) });
  const items = page.slice(page.indexOf('class="feed"')).split('<li').slice(1);
  expect(items[0]).toContain(`<p>${describeBall(last)}</p>`);
  expect(items[1]).toContain('<p>Tucked away for one &amp; no more.</p>');
  expect(items[1]).not.toContain(describeBall(before));
  expect(page).toContain('Commentary by AI');
  expect(live({})).not.toContain('Commentary by AI');
});

it('titles a summary by what it is about, and says who wrote it', () => {
  expect(live({})).not.toContain('Highlights');
  const done = (n: 1 | 2): MatchState => ({ ...state, innings: Array.from({ length: n }, (_, i) => ({ ...state.innings[0]!, number: (i + 1) as 1 | 2, done: true })) });
  expect(live({ state: done(1), summary: summary(state.loop, 1) })).toMatch(/First innings<\/h2>.*One\..*Two\..*Three\..*Written by AI/);
  expect(live({ state: done(2), summary: summary(state.loop, 2) })).toContain('Match summary</h2>');
  expect(live({ summary: summary(state.loop - 1, 2) })).toContain('Last match</h2>');
  expect(live({ summary: summary(state.loop, 1, 'code') })).not.toContain('Written by AI');
});

it('keeps lines and the newest summary, whatever order they come in', () => {
  let socket!: WebSocket;
  const phone = new LiveMatch({
    url: () => 'ws://none',
    WebSocket: class { onmessage = null; onclose = null; constructor() { socket = this as unknown as WebSocket; } close() {} } as unknown as typeof WebSocket,
  });
  phone.start();
  const say = (m: object) => socket.onmessage!({ data: JSON.stringify(m) } as MessageEvent);
  try {
    say({ type: 'commentary-history', lines: [line(5), line(6)], summaries: [summary(1, 1), summary(1, 2)] });
    say(line(8));
    say(line(7, 'a live line takes longer'));
    say(summary(1, 1)); // late
    expect([...phone.getView().lines.keys()].sort()).toEqual([5, 6, 7, 8]);
    expect(phone.getView().lines.get(7)).toBe('a live line takes longer');
    expect(phone.getView().summary).toMatchObject({ loop: 1, innings: 2 });
    // Back after a break without new summaries: nothing we had is lost.
    say({ type: 'commentary-history', lines: [line(8), line(9)], summaries: [] });
    expect(phone.getView().lines.size).toBe(5);
    expect(phone.getView().summary).toMatchObject({ innings: 2 });
    for (let seq = 10; seq < 1000; seq++) say(line(seq));
    expect(phone.getView().lines.size).toBeLessThan(300);
    expect(phone.getView().lines.has(850)).toBe(true); // every ball that is kept has its line
  } finally {
    phone.stop();
  }
});

const user: User = { id: 'me', email: 'meera@example.com', name: 'Meera', role: 'fan' };
const question = (q: Partial<Question>): Question => ({ id: 1, text: 'Who?', answer: null, refused: false, failed: false, ...q });
const ask = (view: Partial<LiveView>, questions: Question[] = [], who: User | null = user) =>
  renderToStaticMarkup(<AskScreen view={{ failures: 0, match, state, ...view } as LiveView} retry={() => {}} user={who} questions={questions} ask={async () => ''} />);

it('covers every state of Ask', () => {
  expect(ask({ match: null })).toContain('Loading the match');
  expect(ask({ match: null, failures: 3 })).toContain('We can’t reach the match');
  const out = ask({}, [], null);
  expect(out).toContain('Sign in to ask');
  expect(out).not.toContain('<input');
  expect(out.match(/<button/g)).toHaveLength(3); // the questions to try lead to the sign-in
  expect(ask({})).toContain('What is the run rate?');
  expect(ask({ state: { ...state, innings: [...state.innings, ...state.innings] } })).toContain('What is the required rate?');
  expect(ask({}, [question({})])).toMatch(/qa--quiet.*Who\?.*Looking at the scorecard/);
  const page = ask({}, [
    question({ text: '<i>Who</i>?', answer: 'Yash Gokhale, with 46.' }),
    question({ id: 2, answer: 'Not in the data.', refused: true }),
    question({ id: 3, answer: 'No answer from the server.', failed: true }),
  ]);
  const items = page.slice(page.indexOf('role="log"')).split('<li').slice(1);
  expect(items[0]).toContain('&lt;i&gt;Who&lt;/i&gt;?');
  expect(items.map((item) => [item.includes('qa--quiet'), item.includes('Ask again')])).toEqual([[false, false], [true, false], [true, true]]);
});

let server: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  server = await startServer();
}, 60_000);
afterAll(() => server?.stop());

it('gets a line for every ball, and true answers, from the real server without any AI', async () => {
  const phone = new LiveMatch({ url: (since) => server.ws + (since === null ? '' : `&since=${since}`) });
  phone.start();
  try {
    await until(() => phone.getView().balls.length > 60);
    const seqs = phone.getView().balls.slice(3).map((b) => b.seq);
    await until(() => seqs.every((seq) => phone.getView().lines.has(seq)));
    for (const text of phone.getView().lines.values()) expect(text).toMatch(/^[A-Z0-9][^{}]+[.!]$/);

    const post = async (path: string, body: unknown, token = '') =>
      (await fetch(server.http + path, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: `Bearer ${token}` } })).json();
    const { token } = await post('/api/auth/signup', { email: 'ask@example.com', password: 'secret1', name: 'Zoya' });
    const { answer, refused } = await post('/api/matches/demo/ask', { question: 'Who is the top scorer?' }, token);
    expect(refused).toBe(false);
    const names = phone.getView().match!.teams.flatMap((team) => team.players.map((p) => p.name));
    expect(names.some((name) => answer.includes(name))).toBe(true);
  } finally {
    phone.stop();
  }
}, 30_000);
