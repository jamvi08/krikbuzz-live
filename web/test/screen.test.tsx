import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { LiveView } from '../src/live.ts';
import { LiveScreen } from '../src/LiveScreen.tsx';
import { currentInnings } from '../src/scoring.ts';
import type { Ball, InningsSummary, MatchStatus } from '../src/types.ts';
import { playInGo, type Step } from './matches.ts';

const EMPTY: LiveView = { status: 'live', match: null, state: null, play: null, balls: [], lines: new Map(), summary: null, caughtUp: null, lastResult: null, leaderboard: null, fives: null, chat: null, failures: 0 };

/** What the screen says, without the tags. */
const text = (view: Partial<LiveView>) =>
  renderToStaticMarkup(<LiveScreen view={{ ...EMPTY, ...view }} retry={() => {}} />)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

it.each([['two matches', []], ['matches scored by hand', ['hand']]] as const)('says something sensible after every ball of %s', async (_, how) => {
  let balls: Ball[] = [];
  let lastResult: LiveView['lastResult'] = null;
  const seen = new Set<string>();
  for await (const { match, ball, state } of playInGo(...how)) {
    if (!state || ball.loop > (how.length ? 9 : 2)) break;
    balls = [ball, ...balls].slice(0, 150);
    if (state.result) lastResult = { loop: state.loop, text: state.result };
    const page = text({ match, state, balls, lastResult });
    const inn = currentInnings(state);

    expect(page, `seq ${ball.seq}`).not.toMatch(/undefined|NaN|\bnull\b|Infinity|\[object/);
    expect(page).toContain(`${ball.score.runs}/${ball.score.wickets} ${ball.score.overs} overs`);

    if (state.result) {
      seen.add('result');
      expect(page).toContain(state.result);
      expect(page).not.toContain('Need');
    } else if (inn.target !== null) {
      seen.add('chase');
      expect(page).toMatch(new RegExp(`Need ${inn.target - inn.runs} from ${match.overs * 6 - inn.balls} balls?\\b`));
    } else if (inn.done) {
      seen.add('break');
      expect(page).toMatch(new RegExp(`need ${inn.runs + 1} to win.*End of innings`));
    }
    if (page.includes('Last match:')) {
      seen.add('last result');
      expect([state.loop > 1, inn.number, inn.balls < 12]).toEqual([true, 1, true]);
    }
    if (page.includes('Free hit next')) seen.add('free hit');
  }
  expect([...seen].sort()).toEqual(['break', 'chase', 'free hit', 'last result', 'result']);
}, 60_000);

it('covers loading and no connection', () => {
  expect(text({ status: 'connecting' })).toContain('Loading the match');
  expect(text({ status: 'connecting', failures: 3 })).toContain('We can’t reach the match');
});

it('covers a match that waits, stands still or is over', async () => {
  const steps: Required<Step>[] = [];
  for await (const step of playInGo('hand')) {
    if (step.ball.loop > 1) break;
    steps.push(step as Required<Step>);
  }
  const { match } = steps[0]!;
  const now = (play: Partial<MatchStatus>, n = 5) => {
    const { state, ball } = steps.at(n)!;
    const summary: InningsSummary = { type: 'summary', matchId: 'demo', seq: 1, loop: 1, innings: 1, team: 'Kraits', score: '9/9', text: 'It was over.', highlights: [], by: 'code' };
    return text({ match, state, balls: [ball], summary, play: { phase: 'live', startsAt: null, note: '', repeats: false, ...play } });
  };
  const soon = now({ phase: 'upcoming', startsAt: '2031-05-06T14:00:00.000Z', note: 'Toss at seven' });
  expect(soon).toMatch(/Toss at seven .*KOK v DEC .*Starts .*6.*The teams .*Yash Gokhale Wicket-keeper/);
  expect(soon).not.toMatch(/Ball by ball|Run rate/);
  expect(now({ phase: 'upcoming' })).toContain('Starts soon');

  expect(now({ note: 'Free entry today' })).toContain('Free entry today');
  expect(now({ phase: 'paused', note: 'Rain' })).toMatch(/Paused: Rain .*At the crease/);
  expect(now({ phase: 'paused' })).toContain('Play is paused');
  expect(now({ phase: 'finished' })).toMatch(/The match was ended early/);
  expect(now({ phase: 'finished' })).not.toContain('At the crease');
  const over = now({ phase: 'finished' }, -1);
  expect(over).toContain(steps.at(-1)!.state.result);
  expect(over).not.toContain('ended early');

  // The summary belongs to an innings that has ended. Staff may have taken its last ball back.
  expect(now({})).not.toContain('It was over.');
  expect(over).toContain('It was over.');
}, 60_000);
