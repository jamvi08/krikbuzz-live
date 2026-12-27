import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { begun, doing, earned, fiveStart, gainsOf, PER_TEAM, place, sideOf, SIZE, standing, surprise, type Five, type Fives, type MyFive as Mine } from '../src/fives.ts';
import { LiveMatch, type LiveView } from '../src/live.ts';
import { bucketOf, nextOver, sameOver, soFar, streak, type Prediction } from '../src/predictions.ts';
import { PredictScreen } from '../src/PredictScreen.tsx';
import { applyBall, newLoop } from '../src/scoring.ts';
import type { User } from '../src/session.ts';
import type { FiveTable, MatchInfo, MatchState, MatchStatus, OverId } from '../src/types.ts';
import { playInGo } from './matches.ts';
import { startServer, until } from './server.ts';

const EMPTY: LiveView = { status: 'live', match: null, state: null, play: null, balls: [], lines: new Map(), summary: null, caughtUp: null, lastResult: null, leaderboard: null, fives: null, chat: null, failures: 0 };
const user: User = { id: 'me', email: 'meera@example.com', name: 'Meera', role: 'fan' };
const NONE: Fives = { mine: [], failed: false, reload: () => {}, save: async () => {}, gains: [], form: null };
const picks = { mine: null, failed: false, reload: () => {}, save: async () => {} };

const text = (view: Partial<LiveView>, fives: Partial<Fives> = {}, who: User | null = user) =>
  renderToStaticMarkup(<PredictScreen view={{ ...EMPTY, ...view }} retry={() => {}} user={who} picks={picks} fives={{ ...NONE, ...fives }} game="five" />)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

const order = (a: OverId, b: OverId) => a.loop - b.loop || a.innings - b.innings || a.over - b.over;
const firstFive = (match: MatchInfo, from = 0): Five => {
  const [a, b] = match.teams.map(({ players }) => players.map(({ name }) => name));
  const players = [...a!.slice(from, from + 3), ...b!.slice(from, from + 2)];
  return { players, captain: players[0]!, vice: players[3]! };
};
const mineOf = (match: MatchInfo, id: OverId, more: Partial<Mine> = {}): Mine => ({
  ...firstFive(match), loop: id.loop, innings: id.innings, over: id.over, rival: firstFive(match, 4), points: 0, rivalPoints: 0, base: null, rank: 0, of: 0, ...more,
});

it('adds up to the same points ball by ball as over the whole match, and always picks a five that is allowed', async () => {
  let state: MatchState | undefined;
  let run: { five: Five; loop: number; sum: number; base: MatchState['points'] } | undefined;
  let checked = 0;
  for await (const { match, ball } of playInGo()) {
    state ??= newLoop(match, 1);
    const before = state;
    const start = fiveStart(match, before, null)!;
    state = applyBall(match, before, ball);
    if (!run || run.loop !== state.loop) {
      if (run) checked++;
      run = { five: surprise(match, before, start), loop: state.loop, sum: 0, base: {} };
      const { players, captain, vice } = run.five;
      expect(new Set(players).size).toBe(SIZE);
      expect(captain).not.toBe(vice);
      expect(players).toEqual(expect.arrayContaining([captain, vice]));
      for (const team of match.teams) expect(players.filter((name) => sideOf(match, name) === team.short).length).toBeLessThanOrEqual(PER_TEAM);
    }
    const gains = gainsOf(run.five, ball, before, state);
    run.sum += gains.reduce((sum, { points }) => sum + points, 0);
    const now = earned(run.five, state.points, run.base);
    if (run.sum !== now) expect.fail(`seq ${ball.seq}: the pops add up to ${run.sum}, the five has ${now}`);
    if (gains.some(({ why }) => !why || /undefined/.test(why))) expect.fail(`seq ${ball.seq}: ${JSON.stringify(gains)}`);
    // The next over is never one that has begun, and late in a match it is the first of the next one.
    if (begun(start, before)) expect.fail(`seq ${ball.seq}: a five would start in an over that has begun`);
    const next = nextOver(match, before)!;
    if (sameOver(start, next) === (next.loop === before.loop && next.innings === 2 && next.over > match.overs - Math.floor(match.overs / 4))) {
      expect.fail(`seq ${ball.seq}: ${JSON.stringify([start, next])}`);
    }
    if (order(start, next) < 0) expect.fail(`seq ${ball.seq}: starts before the next over`);
  }
  expect(checked).toBeGreaterThan(190);
}, 60_000);

it('says something sensible after every ball of two matches', async () => {
  let base: MatchState['points'] | null = null;
  let last: MatchState | undefined;
  const seen = new Set<string>();
  for await (const { match, ball, state } of playInGo()) {
    if (!state || ball.loop > 2) break;
    const from: OverId = { loop: ball.loop, innings: 1, over: 4 };
    if (begun(from, state)) base ??= last?.points ?? {};
    else base = null;
    const mine = mineOf(match, from, { base, rank: base ? 2 : 0, of: base ? 9 : 0 });
    const gains = last && base ? gainsOf(mine, ball, last, state) : [];
    const { mine: points } = standing(mine, state);
    // Somebody else moves up and down around them.
    const other = Math.max(0, points + (ball.seq % 3) * 10 - 10);
    const me = { rank: points >= other ? 1 : 2, userId: user.id, name: user.name, points, captain: mine.captain };
    const zoya = { rank: other >= points ? 1 : 2, userId: 'a', name: 'Zoya', points: other, captain: mine.vice };
    const top = base ? [me, zoya].sort((a, b) => a.rank - b.rank) : [];
    const page = text({ match, state, fives: { loop: ball.loop, count: base ? 9 : 0, top, last: null } }, { mine: [mine], gains });
    expect(page, `seq ${ball.seq}`).not.toMatch(/undefined|NaN|\bnull\b|Infinity|\[object|in 0 balls/);
    expect(page).not.toMatch(/krikbot|computer/i); // fans play against fans
    if (!base) expect(page).toMatch(/Locked in\. Your five starts with over 4, (in \d+ balls?|with the next ball)\./);
    else {
      expect(page).toContain(`Your points ${points} Of 9 fans ${place(me.rank)} `);
      if (state.result) expect(page.includes('You won this match')).toBe(me.rank === 1);
      else expect(page).toContain(points > other ? `You lead by ${points - other}` : points < other ? `${other - points} behind Zoya` : 'Level with Zoya');
    }
    for (const phrase of ['You lead by', 'behind Zoya', 'Level with', 'You won this match', 'Same five again', 'Final table', 'Yet to bat', 'What they just did']) if (page.includes(phrase)) seen.add(phrase);
    last = state;
  }
  expect(seen.size, [...seen].join()).toBeGreaterThanOrEqual(7); // nobody has to win one of the two
}, 60_000);

it('covers signed out, loading, errors and a match without another over', async () => {
  const { value } = await playInGo().next();
  const { match, state } = value! as { match: MatchInfo; state: MatchState };
  const once: MatchStatus = { phase: 'finished', startsAt: null, note: '', repeats: false };

  const signedOut = text({ match, state }, { mine: null }, null);
  expect(signedOut).toContain('Pick your five');
  expect(signedOut).toContain('0 of 3');
  expect(signedOut).not.toMatch(/0-5|6-10/); // one game at a time
  expect(text({ match, state }, { mine: null })).toContain('Loading your five');
  expect(text({ match, state }, { mine: null, failed: true })).toContain('We could not load your five');
  expect(text({ match, state, play: once })).toContain('This match has no over left for a new five.');
  expect(text({ match, state }, { form: { matches: 5, points: { [match.teams[0].players[0]!.name]: 41.6 } } })).toContain('41.6 a match');

  const waiting = mineOf(match, { loop: state.loop + 1, innings: 1, over: 1 });
  expect(text({ match, state }, { mine: [waiting] })).toContain('Locked in. Your five starts with the next match');
  const fives: FiveTable = { loop: state.loop, count: 40, top: [{ rank: 1, userId: 'a', name: 'Zoya', points: 61.5, captain: match.teams[1].players[2]!.name }], last: { loop: 1, name: 'Ravi', points: 312 } };
  const page = text({ match, state, fives }, { mine: [mineOf(match, { loop: state.loop, innings: 1, over: 1 }, { base: {}, rank: 14, of: 40 })] });
  expect(page).toContain('1 Zoya');
  expect(page).toMatch(/14 Meera You, captain \S+/); // below the top ten, but still shown
  expect(page).toContain('Ravi won the last match with 312 points.');
});

it('knows how a pick is doing, and counts the right ones in a row', () => {
  expect([0, 5, 6, 10, 11, 30].map(bucketOf)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  expect(soFar('6-10', 4)).toBe('2 more runs needed');
  expect(soFar('6-10', 7)).toBe('On it, hold there');
  expect(soFar('0-5', 6)).toBe('Went past it');
  expect(soFar('11+', 12)).toBe('You have it');
  const pick = (over: number, points: number | null, runs: number | null = 4): Prediction => ({ loop: 1, innings: 1, over, bucket: '0-5', runs, points });
  expect(streak([])).toBe(0);
  // The one in play and the one that was not bowled do not break it.
  expect(streak([pick(6, null, null), pick(5, 10), pick(4, 0, null), pick(3, 10), pick(2, 3), pick(1, 10)])).toBe(2);
});

it('writes a place the way people say it', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(place)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th']);
});

let server: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  server = await startServer();
}, 60_000);
afterAll(() => server?.stop());

it('starts a five where the real server does, and earns the points on its table', async () => {
  const live = new LiveMatch({ url: (since) => server.ws + (since === null ? '' : `&since=${since}`) });
  live.start();
  try {
    await until(() => live.getView().state !== null && live.getView().fives !== null);
    const call = async (method: string, path: string, body?: unknown, token = '') => {
      const res = await fetch(server.http + path, { method, body: body ? JSON.stringify(body) : undefined, headers: { Authorization: `Bearer ${token}` } });
      return { status: res.status, body: await res.json() };
    };
    const { token, user: fan } = (await call('POST', '/api/auth/signup', { email: 'five@example.com', password: 'secret1', name: 'Zoya' })).body;
    const { match, state, play } = live.getView();
    const { status, body } = await call('POST', '/api/matches/demo/five', surprise(match!, state!, null), token);
    expect(status).toBe(201);
    // An over takes a quarter of a second here, so one may have begun on the way.
    expect([fiveStart(match!, state!, play)!, fiveStart(match!, live.getView().state!, play)!].some((id) => sameOver(id, body.five))).toBe(true);

    await until(() => (live.getView().fives?.top[0]?.points ?? 0) > 0);
    const { five } = { five: (await call('GET', '/api/matches/demo/five', undefined, token)).body.fives[0] as Mine };
    expect(five.base).not.toBeNull();
    // The table that comes with a ball says what the page works out from that ball's scoreboard.
    let same = false;
    await until(() => {
      const view = live.getView();
      const line = view.fives!.top.find(({ userId }) => userId === fan.id);
      return (same ||= view.state!.loop === five.loop && line?.points === standing(five, view.state!).mine);
    });
    expect(live.getView().fives).toMatchObject({ count: 1, top: [{ rank: 1, name: 'Zoya', captain: body.five.captain }] });
    expect(doing(match!, live.getView().state!, match!.teams[0].players[0]!, null).text).not.toBe('');
  } finally {
    live.stop();
  }
});
