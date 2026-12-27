import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, expect, it } from 'vitest';
import type { LiveView } from '../src/live.ts';
import { lockCard } from '../src/lockscreen.ts';
import { MomentBand } from '../src/Moment.tsx';
import { momentOf } from '../src/moments.ts';
import { TeamRow } from '../src/TeamPicker.tsx';
import { NEUTRAL } from '../src/team.ts';
import { playInGo, type Step } from './matches.ts';

/** What counts as a big moment, for whom it is good news, and what the lock screen says. */

const steps: Required<Step>[] = [];
beforeAll(async () => {
  for await (const step of playInGo()) {
    if (!step.state || step.ball.loop > 2) break;
    steps.push(step as Required<Step>);
  }
}, 60_000);

const plain = (html: string) => html.replace(/<\/span><span[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

it('makes good news for one team bad news for the other, in both innings', () => {
  const seen = new Set<string>();
  for (const { match, ball, state } of steps) {
    const [first, second] = match.teams.map(({ id }) => momentOf(match, state, ball, id));
    const watching = momentOf(match, state, ball, NEUTRAL);
    if (!ball.wicket && ball.runsBat !== 4 && ball.runsBat !== 6) {
      expect([first, second, watching], `seq ${ball.seq}`).toEqual([null, null, null]);
      continue;
    }
    expect([first!.mood, second!.mood].sort(), `seq ${ball.seq}`).toEqual(['happy', 'sad']);
    expect(watching!.mood).toBe('happy');

    const batting = match.teams[(ball.loop + ball.innings) % 2 === 0 ? 0 : 1]; // they take turns
    const theirs = momentOf(match, state, ball, batting.id)!;
    expect(theirs.kind).toBe(ball.wicket ? 'wicket' : ball.runsBat === 6 ? 'six' : 'four');
    expect(theirs.mood).toBe(ball.wicket ? 'sad' : 'happy');
    expect(theirs.score).toBe(`${batting.short} ${ball.score.runs}/${ball.score.wickets}`);
    if (ball.wicket) {
      const { runs } = state.innings[ball.innings - 1]!.batters.find(({ name }) => name === ball.wicket!.player)!;
      expect(theirs.text).toMatch(new RegExp(`^We lose \\S+ for ${runs}$`));
    }
    for (const moment of [first!, second!]) {
      const page = plain(renderToStaticMarkup(<MomentBand moment={moment} />));
      expect(page).toMatch(/ (Four|Six|Out) /);
      expect(page).toContain(moment.score);
      expect(page).not.toMatch(/undefined|NaN|null/);
    }
    seen.add(`${ball.loop} ${ball.innings} ${theirs.kind}`);
  }
  expect(seen.size).toBe(12); // four, six and wicket, in both innings of two matches
});

it('enjoys everything with a fan whose team is not playing', () => {
  const { match, ball, state } = steps.find(({ ball }) => ball.wicket)!;
  for (const team of [null, 'a team from an older match']) expect(momentOf(match, state, ball, team)!.mood).toBe('happy');
});

it('keeps the lock screen right after every ball', () => {
  const seen = new Set<string>();
  for (const { match, ball, state } of steps) {
    const view = { match, state, balls: [ball], status: 'live', failures: 0 } as unknown as LiveView;
    const card = lockCard(view, match.teams[0].id)!;
    const inn = state.innings.at(-1)!;
    expect(card.title).toContain(` ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs})`);
    expect(card.text).toContain('Last ball: ');
    expect(`${card.title} ${card.text}`, `seq ${ball.seq}`).not.toMatch(/undefined|NaN|null|Infinity/);
    if (state.result) expect(card.text).toContain(state.result);
    else if (inn.target !== null) expect(card.text).toContain(`Need ${inn.target - inn.runs} from`);
    else expect(card.text).toMatch(inn.done ? /need \d+ to win/ : /^Run rate \d/);
    expect(card.mood).toBe(momentOf(match, state, ball, match.teams[0].id)?.mood ?? null);
    seen.add(state.result ? 'result' : inn.target !== null ? 'chase' : inn.done ? 'break' : 'first');
  }
  expect([...seen].sort()).toEqual(['break', 'chase', 'first', 'result']);
});

it('does not pass off an old score as live on the lock screen', () => {
  const { match, ball, state } = steps[30]!;
  const view = { match, state, balls: [ball], status: 'reconnecting', failures: 1 } as unknown as LiveView;
  expect(lockCard(view, null)!.text).toMatch(/^Reconnecting\. Score from .*\d/);
  expect(lockCard({ ...view, state: null }, null)).toBeNull();
});

it('says which team a fan is with', () => {
  const { match } = steps[0]!;
  const row = (team: string | null) => plain(renderToStaticMarkup(<TeamRow match={match} team={team} onChange={() => {}} />));
  expect(row(match.teams[1].id)).toContain(match.teams[1].name);
  expect(row(NEUTRAL)).toContain('Just watching');
  expect(row(null)).toContain('Pick a team');
});
