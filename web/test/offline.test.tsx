import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { remembered, subscribe, type Alerts } from '../src/alerts.ts';
import { AlertsSetting } from '../src/AlertsSetting.tsx';
import type { LiveView } from '../src/live.ts';
import { LiveScreen } from '../src/LiveScreen.tsx';
import { loadMatch, saveMatch, type SavedMatch } from '../src/saved.ts';
import type { Ball, MatchInfo, MatchState } from '../src/types.ts';
import { spoken } from '../src/voice.ts';
import { playInGo } from './matches.ts';

/** The scorecard without a network, the service worker, and how answers sound. */

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});

const NOTHING: LiveView = { status: 'connecting', match: null, state: null, play: null, balls: [], lines: new Map(), summary: null, caughtUp: null, lastResult: null, leaderboard: null, fives: null, chat: null, failures: 0 };
let match: MatchInfo, state: MatchState, balls: Ball[] = [];
beforeAll(async () => {
  for await (const step of playInGo()) {
    ({ match } = step);
    state = step.state!;
    balls = [step.ball, ...balls];
    if (balls.length === 80) break;
  }
}, 60_000);
const live = (): LiveView => ({ ...NOTHING, status: 'live', match, state, balls, lines: new Map(balls.map(({ seq }) => [seq, `line ${seq}`])) });

const screen = (view: LiveView, more: { saved?: SavedMatch | null; offline?: boolean } = {}) =>
  renderToStaticMarkup(<LiveScreen view={view} retry={() => {}} {...more} />);

it('brings back the scorecard it saved', () => {
  expect(loadMatch('demo')).toBeNull();
  saveMatch(NOTHING); // before the match has come there is nothing worth keeping
  expect(loadMatch('demo')).toBeNull();

  saveMatch(live());
  const saved = loadMatch('demo')!;
  expect(saved).toMatchObject({ match, state });
  expect(loadMatch('another')).toBeNull(); // never the score of one match under the name of the next
  expect(saved.balls).toEqual(balls.slice(0, 60));
  expect([...saved.lines.keys()]).toEqual(saved.balls.map(({ seq }) => seq));

  const page = screen({ ...NOTHING, failures: 1 }, { saved });
  expect(page).toMatch(/No connection\. Score from .*\d/);
  expect(page).toContain(`${balls[0]!.score.runs}/${balls[0]!.score.wickets}`);
  expect(page).toContain(`line ${balls[0]!.seq}<`);
  expect(page).not.toContain('aria-live'); // an old wicket is not news
});

it('has no copy if storage is damaged or blocked', () => {
  storage.set('krikbuzz.scorecard.1', '{"match":');
  expect(loadMatch('demo')).toBeNull();
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } });
  saveMatch(live());
  expect(loadMatch('demo')).toBeNull();
});

it('says that a score is old only when it is', () => {
  const old = /No connection/;
  expect(screen(live())).not.toMatch(old);
  expect(screen({ ...live(), status: 'reconnecting', failures: 1 })).not.toMatch(old); // over in a moment
  expect(screen({ ...live(), status: 'reconnecting', failures: 3 })).toMatch(old);
  expect(screen({ ...live(), status: 'reconnecting', failures: 1 }, { offline: true })).toMatch(old);
  // The live score always wins over the saved one.
  const saved = { ...live(), match, state: { ...state, loop: 99 }, balls: [] };
  expect(screen(live(), { saved })).toContain(`line ${balls[0]!.seq}<`);
});

/** Runs web/sw.js as a browser would, with these files stored. */
function startWorker(files: string[], fetch: (request: Request) => Promise<unknown>, tags = true) {
  const on: Record<string, (event: unknown) => void> = {};
  /** What is on the lock screen. `tags: false` behaves like an iPhone, which never replaces anything itself. */
  let shown: { title: string; tag: string; silent: boolean; renotify: boolean; data: { seq: number; match?: string }; close: () => void }[] = [];
  const registration = {
    showNotification: async (title: string, options: Omit<(typeof shown)[number], 'title' | 'close'>) => {
      const next = { ...options, title, close: () => void (shown = shown.filter((n) => n !== next)) };
      shown = [...shown.filter(({ tag }) => !tags || tag !== next.tag), next];
    },
    getNotifications: async () => shown,
  };
  const self = { addEventListener: (type: string, listener: (event: unknown) => void) => (on[type] = listener), registration };
  const caches = { match: async (path: string) => (files.includes(path) ? `stored ${path}` : undefined) };
  new Function('FILES', 'VERSION', 'self', 'caches', 'fetch', 'location', readFileSync('web/sw.js', 'utf8'))(
    files, 'test', self, caches, fetch, { origin: 'https://app.test' },
  );
  const get = (url: string, method = 'GET') => {
    let answer: unknown = 'not touched';
    on.fetch!({ request: { url: new URL(url, 'https://app.test').href, method }, respondWith: (response: unknown) => (answer = response) });
    return answer;
  };
  const push = async (message: object) => {
    let done: unknown;
    on.push!({ data: { json: () => message }, waitUntil: (work: unknown) => (done = work) });
    await done;
    return shown;
  };
  /** Taps the notification of this match. What happens: a page that is open gets a message, or a new one opens. */
  const tap = async (match: string, open: boolean) => {
    const happened: unknown[] = [];
    const page = { postMessage: (message: unknown) => happened.push(message), focus: async () => happened.push('focus') };
    Object.assign(self, { clients: { matchAll: async () => (open ? [page] : []), openWindow: async (url: string) => happened.push(url) } });
    let done: unknown;
    on.notificationclick!({ notification: { close: () => happened.push('close'), data: { seq: 1, match } }, waitUntil: (work: unknown) => (done = work) });
    await done;
    return happened;
  };
  return { get, push, tap };
}

it('opens the app without a network, and leaves everything else alone', async () => {
  const offline = startWorker(['/', '/app.js'], async () => { throw new Error('offline'); });
  expect(await offline.get('/?source=homescreen')).toBe('stored /');
  expect(await offline.get('/app.js')).toBe('stored /app.js');
  for (const url of ['/api/matches', '/ws', 'https://elsewhere.test/app.js']) expect(offline.get(url)).toBe('not touched');
  expect(offline.get('/', 'POST')).toBe('not touched');

  const page = (status: number) => startWorker(['/', '/app.js'], async () => ({ status })).get('/');
  expect(await page(200)).toEqual({ status: 200 }); // a new version is seen at once
  expect(await page(404)).toEqual({ status: 404 });
  expect(await page(502)).toBe('stored /');
  // During development nothing is stored, so nothing is served from the phone.
  expect(startWorker([], async () => 'x').get('/')).toBe('not touched');
});

it.each([['Android', true], ['an iPhone', false]])('keeps one scoreboard on the lock screen of %s', async (_, tags) => {
  const { push } = startWorker(['/'], async () => null, tags);
  await push({ title: 'KOK 40/2 (5.0)', body: 'Run rate 8.00', quiet: true, seq: 30, match: 'demo' });
  const over = await push({ title: 'KOK 46/2 (6.0)', body: 'Run rate 7.67', quiet: true, seq: 36, match: 'demo' });
  expect(over).toEqual([expect.objectContaining({ title: 'KOK 46/2 (6.0)', silent: true, renotify: false })]);
  // A wicket takes its place too, and is heard.
  const wicket = await push({ title: 'Wicket!', body: 'Out.', quiet: false, seq: 38, match: 'demo' });
  expect(wicket).toEqual([expect.objectContaining({ title: 'Wicket!', body: 'Out.', silent: false, renotify: true })]);
  // Another match has a place of its own.
  await push({ title: 'KAV 9/0 (1.0)', body: '', quiet: true, seq: 6, match: 'kav-tha' });
  const both = await push({ title: 'KAV 12/0 (2.0)', body: '', quiet: true, seq: 12, match: 'kav-tha' });
  expect(both.map(({ title }) => title)).toEqual(['Wicket!', 'KAV 12/0 (2.0)']);
});

it('opens the match that the notification is about', async () => {
  const { tap } = startWorker(['/'], async () => null);
  expect(await tap('kav-tha', true)).toEqual(['close', { watch: 'kav-tha' }, 'focus']);
  expect(await tap('kav-tha', false)).toEqual(['close', '/?match=kav-tha#live']);
});

it('remembers the alerts of every match, and those from when there was only one', () => {
  expect(remembered()).toEqual({});
  localStorage.setItem('krikbuzz.alerts', 'overs');
  expect(remembered()).toEqual({ demo: 'overs' });
  localStorage.setItem('krikbuzz.alerts', '{"demo":"wickets","x":"overs"}');
  expect(remembered()).toEqual({ demo: 'wickets', x: 'overs' });
  localStorage.setItem('krikbuzz.alerts', '{"demo":');
  expect(remembered()).toEqual({});
});

it('offers every over only where a new score can quietly replace the last', () => {
  const alerts: Alerts = { state: 'ready', level: 'wickets', busy: false, problem: '', choose: async () => {} };
  const choices = (signedIn = true) => renderToStaticMarkup(<AlertsSetting alerts={alerts} signedIn={signedIn} />);
  vi.stubGlobal('navigator', {}); // Android
  expect(choices()).toContain('Every over');
  // A fan who has signed out can still turn them off, but not on.
  expect(choices(false)).toContain('Every over');
  alerts.level = 'off';
  expect(choices(false)).not.toContain('Every over');
  expect(choices(false)).toContain('Sign in to turn this on.');
  vi.stubGlobal('navigator', { standalone: true }); // an iPhone, which pops up every one of them
  expect(choices()).not.toContain('Every over');
  expect(choices()).toContain('Wickets on your lock screen');
  localStorage.setItem('krikbuzz.alerts', 'overs');
  expect(remembered()).toEqual({ demo: 'wickets' });
  vi.stubGlobal('navigator', {});
});

it('tells the server what this phone wants on its lock screen, and where to send it', async () => {
  const sent: unknown[] = [];
  const subscription = { toJSON: () => ({ endpoint: 'https://phone.example/1', keys: { p256dh: 'p', auth: 'a' } }) };
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve({ pushManager: { subscribe: async () => subscription } }) } });
  vi.stubGlobal('fetch', async (path: string, { method, body }: { method: string; body: string }) => {
    sent.push([method, path, JSON.parse(body)]);
    return new Response('{}');
  });
  for (const level of ['wickets', 'overs'] as const) await subscribe('/api/matches/demo/alerts', 'key', level);
  expect(sent).toEqual([false, true].map((overs) => ['POST', '/api/matches/demo/alerts', { ...subscription.toJSON(), overs }]));
});

it('reads scores the way fans say them', () => {
  expect(spoken('Konkan Kraits are 87/4 after 11.2 overs, chasing 160/10.')).toBe('Konkan Kraits are 87 for 4 after 11.2 overs, chasing 160 for 10.');
});
