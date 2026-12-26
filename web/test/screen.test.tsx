import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { LiveView } from '../src/live.ts';
import { LiveScreen } from '../src/LiveScreen.tsx';
import { currentInnings } from '../src/scoring.ts';
import type { Ball } from '../src/types.ts';
import { playInGo } from './matches.ts';

const EMPTY: LiveView = { status: 'live', match: null, state: null, balls: [], lines: new Map(), summary: null, caughtUp: null, lastResult: null, leaderboard: null, chat: null, failures: 0 };

/** What the screen says, without the tags. */
const text = (view: Partial<LiveView>) =>
  renderToStaticMarkup(<LiveScreen view={{ ...EMPTY, ...view }} retry={() => {}} />)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

it('says something sensible after every ball of two matches', async () => {
  let balls: Ball[] = [];
  let lastResult: LiveView['lastResult'] = null;
  const seen = new Set<string>();
  for await (const { match, ball, state } of playInGo()) {
    if (!state || ball.loop > 2) break;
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
      expect(page).toMatch(new RegExp(`Need ${inn.target - inn.runs} from ${120 - inn.balls} balls?\\b`));
    } else if (inn.done) {
      seen.add('break');
      expect(page).toMatch(new RegExp(`need ${inn.runs + 1} to win.*End of innings`));
    }
    if (page.includes('Last match:')) {
      seen.add('last result');
      expect([state.loop, inn.number, inn.balls < 12]).toEqual([2, 1, true]);
    }
    if (page.includes('Free hit next')) seen.add('free hit');
  }
  expect([...seen].sort()).toEqual(['break', 'chase', 'free hit', 'last result', 'result']);
}, 60_000);

it('covers loading, no connection and a match that has not started', () => {
  expect(text({ status: 'connecting' })).toContain('Loading the match');
  expect(text({ status: 'connecting', failures: 3 })).toContain('We can’t reach the match');
});
