import { afterAll, beforeAll, expect, it } from 'vitest';
import { LiveMatch } from '../src/live.ts';
import { nextOver, overName, whenItStarts } from '../src/predictions.ts';
import { applyBall, currentInnings, newLoop } from '../src/scoring.ts';
import type { MatchState, MatchStatus, OverId } from '../src/types.ts';
import { lastOver, playInGo, sameOver, type Step } from './matches.ts';
import { startServer, until } from './server.ts';

// The website does not offer predictions of an over, but the server does, and My Five and the
// phone app go by the same rules.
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

it('says when that over starts, after every ball of two matches', async () => {
  const seen = new Set<string>();
  for await (const { match, ball, state } of playInGo()) {
    if (!state || ball.loop > 2) break;
    const next = nextOver(match, state)!;
    const said = `${overName(next, state)}, ${whenItStarts(state, next)}`;
    expect(said, `seq ${ball.seq}`).toMatch(/^over \d+( of the (second innings|next match))?, when over \d+ starts, (in [1-6] balls?|with the next ball)\.$/);
    for (const phrase of ['of the second innings', 'of the next match', 'with the next ball', 'in 1 ball.']) if (said.includes(phrase)) seen.add(phrase);
  }
  expect([...seen].sort()).toEqual(['in 1 ball.', 'of the next match', 'of the second innings', 'with the next ball']);
}, 60_000);

it('offers nothing when there is no next match', async () => {
  const once: MatchStatus = { phase: 'live', startsAt: null, note: '', repeats: false };
  let last: Required<Step> | undefined;
  for await (const step of playInGo('hand')) {
    if (!step.state || step.ball.loop > 1) break;
    const { match, state } = (last = step as Required<Step>);
    const inn = currentInnings(state);
    const final = inn.number === 2 && (inn.over.number === match.overs || inn.done);
    expect(nextOver(match, state, once) === null, `seq ${step.ball.seq}`).toBe(final);
    expect(nextOver(match, state, { ...once, repeats: true })).toEqual(nextOver(match, state));
    // Staff can end a match at any time.
    expect(nextOver(match, state, { ...once, phase: 'finished', repeats: true })).toBeNull();
  }
  expect(last!.state.result).not.toBeNull();
}, 60_000);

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
