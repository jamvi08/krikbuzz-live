import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { place, whole } from '../src/admin/Photo.tsx';
import { told } from '../src/admin/Files.tsx';
import type { Report } from '../src/admin/api.ts';
import { Face, Who } from '../src/Face.tsx';
import { ageOf, batting, bowling, careerOf, dayOf, initials, rightNow, type Career } from '../src/players.ts';
import type { MatchInfo, MatchState } from '../src/types.ts';

const nothing: Career = {
  matches: 0, innings: 0, notOut: 0, runs: 0, best: 0, bestOut: false, fifties: 0, hundreds: 0, fours: 0, sixes: 0, counted: 0, faced: 0,
  bowled: 0, spells: 0, maidens: 0, conceded: 0, wickets: 0, bestWickets: 0, bestConceded: 0, catches: 0, stumpings: 0, runOuts: 0,
};
const figures = (career: Partial<Career>) => Object.fromEntries(careerOf({ ...nothing, ...career }).map(({ title, figures }) => [title, Object.fromEntries(figures)]));

it('adds up a career', () => {
  expect(careerOf(nothing)).toEqual([]);
  expect(figures({ matches: 3, innings: 3, notOut: 1, runs: 101, best: 60, bestOut: false, fifties: 1, counted: 90, faced: 60 })).toEqual({
    Batting: expect.objectContaining({ Runs: 101, Best: '60*', Average: '50.50', 'Strike rate': '150.00', '50s / 100s': '1 / 0', 'Not out': 1 }),
  });
  // Never out, and nobody counted the balls: there is no average and no strike rate.
  expect(figures({ innings: 1, notOut: 1, runs: 8, best: 8 }).Batting).toMatchObject({ Average: '-', 'Strike rate': '-' });
  expect(figures({ spells: 2, bowled: 45, conceded: 50, wickets: 4, bestWickets: 3, bestConceded: 20 }).Bowling).toMatchObject({
    Wickets: 4, Overs: '7.3', Best: '3/20', Economy: '6.67', Average: '12.50',
  });
  expect(figures({ spells: 1, bowled: 0, conceded: 3 }).Bowling).toMatchObject({ Economy: '-', Average: '-' }); // a wide, and then the end
  expect(figures({ catches: 2 })).toEqual({ 'In the field': { Catches: 2, Stumpings: 0, 'Run outs': 0 } });
});

it('writes scores as cricket does', () => {
  expect(batting({ runs: 45, balls: 30, out: '' })).toBe('45* (30)');
  expect(batting({ runs: 0, balls: null, out: 'bowled' })).toBe('0');
  expect(bowling({ wickets: 2, conceded: 24, bowled: 20 })).toBe('2/24 (3.2)');
  expect(bowling({ wickets: 0, conceded: 9, bowled: 6 })).toBe('0/9 (1)');
  expect(ageOf('1998-04-23', new Date(2026, 3, 22))).toBe(27);
  expect(ageOf('1998-04-23', new Date(2026, 3, 23))).toBe(28);
  expect(dayOf('2025-11-30')).toContain('30'); // the same day wherever the reader is
  expect(['Ishaan Velkar', 'Ann Mary Lee', 'Pelé', ''].map(initials)).toEqual(['IV', 'AL', 'P', '']);
});

const match = { teams: [{ id: 'a', players: [{ id: 'ann', name: 'Ann', role: 'bat' }, { name: 'Old One', role: 'bat' }] }, { id: 'b', players: [{ id: 'bo', name: 'Bo', role: 'bowl' }] }] } as unknown as MatchInfo;

it('says what a player has done in the match that is on', () => {
  const line = { runs: 12, balls: 9, out: null };
  const state = { result: null, innings: [{ batters: [{ name: 'Ann', ...line }], bowlers: [{ name: 'Bo', wickets: 1, runs: 7, balls: 8 }] }, { batters: [], bowlers: [{ name: 'Ann', wickets: 0, runs: 4, balls: 6 }] }] } as unknown as MatchState;
  expect(rightNow(match, state, 'ann')).toBe('12* (9) and 0/4 (1)');
  expect(rightNow(match, state, 'bo')).toBe('1/7 (1.2)');
  expect(rightNow(match, state, 'cy')).toBeNull();
  expect(rightNow(match, { ...state, result: 'Tie' } as unknown as MatchState, 'ann')).toBeNull(); // it is in the list by then
  expect(rightNow(null, null, 'ann')).toBeNull();
});

it('leads from a name to the page of the player', () => {
  expect(renderToStaticMarkup(<Who match={match} name="Ann" />)).toBe('<a class="who" href="#player/ann">Ann</a>');
  expect(renderToStaticMarkup(<Who match={match} name="Old One" />)).toBe('Old One');
  expect(renderToStaticMarkup(<Face name="Ann Lee" />)).toContain('AL');
  expect(renderToStaticMarkup(<Face name="Ann Lee" photo="abc" />)).toContain('src="/api/photos/abc.jpg"');
});

it('cuts a square out of a picture without a gap', () => {
  expect(place(400, 200, 100, { zoom: 1, x: 0.5, y: 0.5 })).toEqual({ x: -50, y: 0, w: 200, h: 100 });
  expect(place(400, 200, 100, { zoom: 1, x: 0, y: 0 })).toMatchObject({ x: -0 });
  expect(place(400, 200, 100, { zoom: 2, x: 1, y: 1 })).toEqual({ x: -300, y: -100, w: 400, h: 200 });
  // All of a logo, with the same room above and below.
  expect(place(400, 200, 100, { zoom: whole(400, 200), x: 0.5, y: 0.5 })).toEqual({ x: 0, y: 25, w: 100, h: 50 });
});

it('says what a file does', () => {
  const report: Report = { kind: 'players', lines: 5, added: 1, changed: 2, same: 2, newTeams: ['Goa Gulls'], extra: ['Nickname'], ignored: [], problems: [], saved: false };
  expect(told(report)).toEqual(['1 new player, 2 changed, 2 the same as before', 'New team: Goa Gulls', 'Shown as details of their own: Nickname']);
  expect(told({ ...report, kind: 'scores', added: 3, changed: 0, same: 0, newTeams: [], extra: [], ignored: ['Weather'] })).toEqual([
    '3 new scores', 'We do not know these columns, so they are left out: Weather',
  ]);
});
