import type { MatchSummary } from '@web/types.ts';
import { expect, it } from 'vitest';
import { NEUTRAL, teamIn } from '@/live/teams.ts';
import { firstChoice, heading, sections, sides, standing, word } from '@/matches/words.ts';

const lions = { id: 'a', name: 'Lions', short: 'LIO' };
const tigers = { id: 'b', name: 'Tigers', short: 'TIG' };
const bears = { id: 'c', name: 'Bears', short: 'BEA' };
const line = (batting: string, runs: number, balls: number, innings = 1) => ({ batting, innings, runs, wickets: 2, balls, overs: `${Math.floor(balls / 6)}.${balls % 6}` });
const base: MatchSummary = {
  id: 'one', title: 'Lions vs Tigers', venue: 'Test Ground', overs: 10, status: 'live', teams: [lions, tigers],
  score: line('a', 0, 0), first: null, lastSeq: 0, result: null, startsAt: null, note: '',
};

it('says how each match stands', () => {
  expect(standing(base)).toBe('Lions are batting first');
  expect(standing({ ...base, first: line('a', 80, 60), score: line('b', 30, 24, 2) })).toBe('Need 51 from 36 balls');
  expect(standing({ ...base, status: 'upcoming', note: 'Toss at 7' })).toBe('Starts soon. Toss at 7');
  expect(standing({ ...base, status: 'paused', note: 'Rain' })).toBe('Paused: Rain');
  expect(standing({ ...base, status: 'finished' })).toBe('Ended early');
  expect(standing({ ...base, status: 'finished', result: 'Lions won by 3 runs' })).toBe('Lions won by 3 runs');
});

it('does not write the names of the teams twice', () => {
  expect(heading(base)).toBe('10 overs a side, Test Ground');
  expect(heading({ ...base, title: 'The final' })).toBe('The final');
});

it('gives a score only to a team that has batted', () => {
  expect(sides(base).map(({ line }) => line?.runs)).toEqual([0, undefined]);
  expect(sides({ ...base, status: 'upcoming' }).map(({ line }) => line)).toEqual([null, null]);
  expect(sides({ ...base, first: line('a', 80, 60), score: line('b', 30, 24, 2) }).map(({ line }) => line?.runs)).toEqual([80, 30]);
});

it('sorts the matches as a fan looks for them', () => {
  const soon = { ...base, id: 'soon', status: 'upcoming' as const };
  const list: MatchSummary[] = [
    { ...base, id: 'done', status: 'finished' },
    soon,
    { ...soon, id: 'later', startsAt: '2026-12-28T10:00:00Z' },
    { ...soon, id: 'first', startsAt: '2026-12-27T10:00:00Z' },
    { ...base, id: 'rain', status: 'paused' },
  ];
  expect(sections(list).map(({ title, matches }) => [title, ...matches.map(({ id }) => id)])).toEqual([
    ['Live now', 'rain'],
    ['Coming up', 'first', 'later', 'soon'],
    ['Finished', 'done'],
  ]);
  expect(firstChoice(list)).toBe('done');
  expect(firstChoice([...list, { ...base, id: 'demo', status: 'finished' }])).toBe('demo');
  expect(firstChoice([])).toBeUndefined();
});

it('passes on what the people who run the match say', () => {
  const play = { phase: 'live' as const, startsAt: null, note: '', repeats: false };
  expect(word(play, false)).toBe('');
  expect(word({ ...play, phase: 'paused' }, false)).toBe('Play is paused');
  expect(word({ ...play, phase: 'finished' }, false)).toBe('The match was ended early.');
  expect(word({ ...play, phase: 'finished' }, true)).toBe('');
});

it('asks for a team only when it cannot know', () => {
  const [one, two] = [{ id: 'one', teams: [lions, tigers] }, { id: 'two', teams: [bears, tigers] }].map((match) => ({ ...match, teams: match.teams.map((team) => ({ ...team, players: [] })) })) as never as Parameters<typeof teamIn>[0][];
  expect(teamIn(one!, [])).toBeNull();
  expect(teamIn(two!, [['one', 'b']])).toBe('b'); // with them in the next match too
  expect(teamIn(two!, [['one', 'a']])).toBeNull();
  expect(teamIn(two!, [['one', NEUTRAL]])).toBe(NEUTRAL);
  expect(teamIn(one!, [['one', 'a'], ['two', 'b']])).toBe('a');
});
