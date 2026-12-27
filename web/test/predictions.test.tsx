import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Fives } from '../src/fives.ts';
import { LiveMatch, type LiveView } from '../src/live.ts';
import { lastOver, nextOver, sameOver, type Picks, type Prediction } from '../src/predictions.ts';
import { PredictScreen } from '../src/PredictScreen.tsx';
import { applyBall, currentInnings, newLoop } from '../src/scoring.ts';
import type { User } from '../src/session.ts';
import type { MatchState, MatchStatus, OverId, Standing } from '../src/types.ts';
import { playInGo, type Step } from './matches.ts';
import { startServer, until } from './server.ts';

const EMPTY: LiveView = { status: 'live', match: null, state: null, play: null, balls: [], lines: new Map(), summary: null, caughtUp: null, lastResult: null, leaderboard: null, fives: null, chat: null, failures: 0 };
const user: User = { id: 'me', email: 'meera@example.com', name: 'Meera', role: 'fan' };
const FIVES: Fives = { mine: null, failed: false, reload: () => {}, save: async () => {}, gains: [], form: null };
const NONE: Picks = { mine: null, failed: false, reload: () => {}, save: async () => {} };

const text = (view: Partial<LiveView>, who: User | null = user, picks: Partial<Picks> = {}) =>
  renderToStaticMarkup(<PredictScreen view={{ ...EMPTY, ...view }} retry={() => {}} user={who} picks={{ ...NONE, ...picks }} fives={FIVES} />)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

const order = (a: OverId, b: OverId) => a.loop - b.loop || a.innings - b.innings || a.over - b.over;

it('always offers the over that really comes next, in 200 matches', async () => {
  let state: MatchState | undefined;
  let starts = 0;
  for await (const { match, ball } of playInGo()) {
    state ??= newLoop(match, 1);
    const next = nextOver(match, state)!;
    const isNew = !sameOver(ball, lastOver(state));
    if (isNew) starts++;
    if (isNew !== sameOver(ball, next) || (!isNew && order(next, ball) <= 0)) {
      expect.fail(`seq ${ball.seq} is in ${JSON.stringify([ball.loop, ball.innings, ball.over])}, offered ${JSON.stringify(next)}`);
    }
    state = applyBall(match, state, ball);
  }
  expect(starts).toBeGreaterThan(7000);
}, 60_000);

it('says something sensible after every ball of two matches', async () => {
  const seen = new Set<string>();
  let predictions: Prediction[] = [];
  for await (const { match, ball, state } of playInGo()) {
    if (!state || ball.loop > 2) break;
    const inn = currentInnings(state);
    const next = nextOver(match, state)!;
    // One pick for the over being played and, every other over, one for the next.
    predictions = [{ ...lastOver(state), bucket: '6-10', runs: null, points: null }];
    if (next.over % 2) predictions.unshift({ ...next, bucket: '11+', runs: null, points: null });
    const page = text({ match, state, leaderboard: [] }, user, { mine: { predictions, standing: null } });

    expect(page, `seq ${ball.seq}`).not.toMatch(/undefined|NaN|\bnull\b|Infinity|\[object|in 0 balls/);
    expect(page).toContain(`6-10 ${inn.over.runs} In play`);
    if (next.over % 2) {
      expect(page).toMatch(/You picked 11\+ for over \d+.* You can predict again when/);
      expect(page).toContain('Waiting');
    } else {
      expect(page).toMatch(/Runs in over \d+.* Closes when over \d+ starts, (in [1-6] balls?|with the next ball)\./);
    }
    for (const phrase of ['of the second innings', 'of the next match', 'with the next ball', 'in 1 ball.']) if (page.includes(phrase)) seen.add(phrase);
  }
  expect([...seen].sort()).toEqual(['in 1 ball.', 'of the next match', 'of the second innings', 'with the next ball']);
}, 60_000);

it('offers nothing when there is no next match', async () => {
  const once: MatchStatus = { phase: 'live', startsAt: null, note: '', repeats: false };
  const shut = /There is no over left to predict/;
  let last: Required<Step> | undefined;
  for await (const step of playInGo('hand')) {
    if (!step.state || step.ball.loop > 1) break;
    const { match, state } = (last = step as Required<Step>);
    const inn = currentInnings(state);
    const final = inn.number === 2 && (inn.over.number === match.overs || inn.done);
    expect(nextOver(match, state, once) === null, `seq ${step.ball.seq}`).toBe(final);
    expect(nextOver(match, state, { ...once, repeats: true })).toEqual(nextOver(match, state));
    expect(text({ match, state, play: once, leaderboard: [] }).match(shut) !== null).toBe(final);
    // Staff can end a match at any time.
    expect(nextOver(match, state, { ...once, phase: 'finished', repeats: true })).toBeNull();
  }
  expect(last!.state.result).not.toBeNull();
}, 60_000);

it('covers signed out, loading, errors, results and the leaderboard', async () => {
  const { value } = await playInGo().next();
  const { match, state } = value!;
  const line = (rank: number, userId: string, points: number): Standing => ({ rank, userId, name: `Fan ${userId}`, points });
  const old = { loop: 1, innings: 1, bucket: '0-5' } as const;

  expect(text({ status: 'connecting' })).toContain('Loading the match');
  expect(text({ match, state })).toMatch(/Next over My Five Predict the next over/); // both games, side by side
  expect(text({ status: 'connecting', failures: 3 })).toContain('We can’t reach the match');
  const signedOut = text({ match, state, leaderboard: [line(1, 'a', 10)] }, null);
  expect(signedOut).toContain('Sign in to predict');
  expect(signedOut).toContain('1 Fan a 10');
  expect(signedOut).not.toContain('Your predictions');
  expect(text({ match, state })).toContain('Loading the leaderboard');
  expect(text({ match, state }, user, { failed: true })).toContain('We could not load your predictions');
  expect(text({ match, state, leaderboard: [] })).toContain('Nobody has predicted yet');
  expect(text({ match, state }, user, { mine: { predictions: [], standing: null } })).toContain('None yet');

  const results = [
    { ...old, over: 9, runs: null, points: 0 },
    { ...old, over: 8, runs: 4, points: 10 },
  ];
  const page = text({ match, state, leaderboard: [line(1, 'a', 90)] }, user, { mine: { predictions: results, standing: { ...line(12, 'me', 10), name: 'Meera' } } });
  expect(page).toContain('9 0-5 Not bowled');
  expect(page).toContain('8 0-5 4 10');
  expect(page).toContain('1 Fan a 90 12 Meera You 10'); // below the top ten, but still shown
  expect(text({ match, state, leaderboard: [line(1, 'me', 90)] }, user, { mine: { predictions: [], standing: line(1, 'me', 90) } }).match(/Fan me/g)).toHaveLength(1);
});

let server: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  server = await startServer();
}, 60_000);
afterAll(() => server?.stop());

it('shows points from the real server on the live leaderboard', async () => {
  const live = new LiveMatch({ url: (since) => server.ws + (since === null ? '' : `&since=${since}`) });
  live.start();
  try {
    await until(() => live.getView().leaderboard !== null);
    expect(live.getView().leaderboard).toEqual([]);
    const post = async (path: string, body: unknown, token = '') => {
      const res = await fetch(server.http + path, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: `Bearer ${token}` } });
      return { status: res.status, body: await res.json() };
    };
    const { token, user: fan } = (await post('/api/auth/signup', { email: 'live@example.com', password: 'secret1', name: 'Zoya' })).body;
    // An over takes a quarter of a second here, so the first try can come too late.
    let status = 0;
    for (let i = 0; i < 20 && status !== 201; i++) {
      const { match, state } = live.getView();
      const { innings, over } = nextOver(match!, state!)!;
      ({ status } = await post('/api/matches/demo/predictions', { innings, over, bucket: '6-10' }, token));
    }
    expect(status).toBe(201);
    // The middle range is beside both others, so it always scores. Until its over ends it stands at 0.
    await until(() => (live.getView().leaderboard![0]?.points ?? 0) > 0);
    expect(live.getView().leaderboard).toEqual([{ rank: 1, userId: fan.id, name: 'Zoya', points: expect.toBeOneOf([3, 10]) }]);
  } finally {
    live.stop();
  }
});
