import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  addMatch, addModerator, addOwner, addPlayer, addTeam, allMatches, allTeams, deletePlayer, deleteScore, deleteTeam, editMatch, editPlayer, editTeam, getFile, giveMatches,
  oneMatch, ownersOf, ownTeams, removeOwner, scoreBall, sendFile, setLineup, setPhase, undoBall, uploadedScores, type Details, type Play,
} from '../src/admin/api.ts';
import { settingsOf } from '../src/admin/MatchForm.tsx';
import { Scorer } from '../src/admin/Scorer.tsx';
import { homeOf, missing, renamed, sideOf, type Squad } from '../src/admin/teams.ts';
import { profileOf, teamPage, type Club } from '../src/players.ts';
import { LiveMatch } from '../src/live.ts';
import { firstChoice, refreshMatches } from '../src/matches.ts';
import { MatchesScreen, standing } from '../src/MatchesScreen.tsx';
import { signIn, signOut, type ApiError } from '../src/session.ts';
import { NEUTRAL, teamIn } from '../src/team.ts';
import type { MatchSummary, ServerMessage } from '../src/types.ts';
import { admin, startServer, until } from './server.ts';

/** Many matches: the portal's requests and the phone's live client, against the real Go server. */

let server: Awaited<ReturnType<typeof startServer>>;
let clubs: Club[];
let SQUADS: Squad[];
const real = globalThis.fetch;
beforeAll(async () => {
  server = await startServer();
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => real(server.http + path, init));
  await signIn(admin.email, admin.password);
  clubs = await allTeams();
  // The server has them by name. The tests start with the two of the demo match.
  const first = ['kok', 'dec', 'kav'];
  clubs = [...first.map((id) => clubs.find((club) => club.id === id)!), ...clubs.filter(({ id }) => !first.includes(id))];
  SQUADS = clubs.map(sideOf);
}, 60_000);
afterAll(async () => {
  signOut();
  await server?.stop();
  vi.unstubAllGlobals();
});
const open: LiveMatch[] = [];
afterEach(() => open.splice(0).forEach((live) => live.stop()));

type Draft = Parameters<typeof settingsOf>[0];
const draft = (more: Partial<Draft> = {}): Draft => ({
  title: '', venue: 'Test Ground', overs: '2', teams: [SQUADS[0]!, SQUADS[1]!], scoring: 'manual', repeats: false,
  seconds: '', pitch: '', favourite: '', start: 'self', startsAt: '', note: '', shown: true, ...more,
});
const watch = (id: string) => {
  const heard: ServerMessage['type'][] = [];
  class Noted extends globalThis.WebSocket {
    constructor(url: string | URL) {
      super(url);
      this.addEventListener('message', ({ data }) => heard.push(JSON.parse(data).type));
    }
  }
  const live = new LiveMatch({ url: (since) => server.ws.replace('demo', id) + (since === null ? '' : `&since=${since}`), WebSocket: Noted, backoffMs: 50 });
  live.start();
  open.push(live);
  return { live, heard, view: live.getView };
};
const dot: Play = { bowler: '', extra: '', runs: 0, wicket: null };

it('can set up a match with any of the ready-made teams', async () => {
  const made: string[] = [];
  for (let i = 0; i < SQUADS.length; i += 2) {
    const { settings, match } = await addMatch(settingsOf(draft({ teams: [SQUADS[i]!, SQUADS[i + 1]!], favourite: '1', pitch: 'batting', scoring: 'auto', seconds: '1.5' }), null));
    expect(settings).toMatchObject({ title: `${SQUADS[i]!.name} vs ${SQUADS[i + 1]!.name}`, phase: 'upcoming', intervalMs: 1500, favourite: SQUADS[i + 1]!.short.toLowerCase() });
    expect(match.teams.map(({ name, short, players }) => ({ name, short, players }))).toEqual([SQUADS[i], SQUADS[i + 1]]);
    made.push(settings.id);
  }
  expect(new Set(SQUADS.flatMap(({ players }) => players.map(({ name }) => name))).size).toBe(SQUADS.length * 11);
  expect((await allMatches()).map(({ id }) => id)).toEqual(['demo', ...made]);
});

it('puts a team into a match', () => {
  const player = (name: string, role: Club['players'][number]['role'], bowls?: 'pace') => ({ id: name.toLowerCase(), name, role, ...(bowls && { bowls }), photo: 'x', shirt: 7, playing: false });
  const many = Array.from({ length: 12 }, (_, i) => player(`Bat${i}`, 'bat'));
  const club: Club = { id: 'big', name: 'Big Team', short: 'BIG', photo: '', players: [...many, player('Keeper', 'wk'), player('Fast', 'bowl', 'pace')] };
  const side = sideOf(club);
  expect(side.players).toHaveLength(11);
  expect(side.players.at(-1)).toEqual({ id: 'keeper', name: 'Keeper', role: 'wk' }); // further down the list, but there has to be one
  expect(sideOf({ ...club, players: many }).players).toHaveLength(11);
  // Once somebody has said who plays, it is those, whether or not that is enough.
  const chosen = club.players.map((one) => ({ ...one, playing: ['Bat3', 'Keeper'].includes(one.name) }));
  expect(sideOf({ ...club, players: chosen }).players.map(({ name }) => name)).toEqual(['Bat3', 'Keeper']);
  expect(missing(sideOf({ ...club, players: chosen }).players)).toBe('At least five have to play.');
  expect(missing([...many.slice(0, 5)])).toBe('One of them has to be the wicket-keeper.');
  expect(missing([...many.slice(0, 5), player('Keeper', 'wk')])).toBe('At least two of them have to bowl.');
  expect(missing([...many.slice(0, 5), player('Keeper', 'wk'), player('Other', 'wk')])).toBe('Only one wicket-keeper can play.');
  expect(missing([...many.slice(0, 5), player('Keeper', 'wk'), player('Fast', 'bowl', 'pace'), player('Slow', 'all', 'pace')])).toBeNull();
  expect(homeOf(side, [...clubs, club])).toBe(club);
  expect(homeOf({ ...side, players: [{ name: 'Nobody', role: 'bat' }] }, clubs)).toBeUndefined();
  // Another name is another player: one of the team, or somebody new in the same place.
  expect(renamed(side.players[0]!, 'fast', club)).toEqual({ id: 'fast', name: 'Fast', role: 'bowl', bowls: 'pace' });
  expect(renamed(side.players[0]!, 'Someone New', club)).toEqual({ name: 'Someone New', role: 'bat' });
});

it('changes teams and players, and fans see it', async () => {
  const { id: team, teams } = await addTeam('Goa Gulls', 'GOA');
  expect(teams.at(-1)).toMatchObject({ id: team, players: [] });
  await expect(addTeam('Goa Gulls', 'GUL')).rejects.toMatchObject({ status: 409 });
  const { id } = await addPlayer({ teamId: team, name: 'Rui Fernandes', role: 'all', bowls: 'spin' });
  const { id: second } = await addPlayer({ teamId: team, name: 'Joao Dias', role: 'wk', bowls: '' });
  const sorted = await editTeam(team, 'Goa Gulls', 'GOA', { order: [second, id], playing: [id] });
  expect(sorted.team.players.map(({ name, playing }) => [name, playing])).toEqual([['Joao Dias', false], ['Rui Fernandes', true]]);
  const details = { ...sorted.team.details, about: 'By the sea.', captain: id, founded: 2009, facts: [{ label: 'Colours', value: 'Red' }] };
  expect((await editTeam(team, 'Goa Gulls', 'GOA', { details })).team).toMatchObject({ details, players: [{ playing: false }, { playing: true }] });
  const { player } = await profileOf(id);
  const saved = await editPlayer({ ...player, shirt: 9, born: '1999-02-28', bats: 'left', style: 'Left-arm spin', about: 'Turns it both ways.', facts: [{ label: 'Nickname', value: 'Rocket' }, { label: '', value: '' }] });
  expect(saved.player).toMatchObject({ shirt: 9, born: '1999-02-28', facts: [{ label: 'Nickname', value: 'Rocket' }] });
  expect(saved.career.matches).toBe(0);

  const file = (text: string) => new File([text], 'scores.csv', { type: 'text/csv' });
  const wrong = await sendFile(file('date,player,match,runs\n2025-11-30,Rui Fernandes,Cup final,many\n'), true);
  expect(wrong).toMatchObject({ kind: 'scores', saved: false, problems: [{ line: 2 }] });
  const right = file('date,player,match,against,runs,balls,fours\n30/11/2025,Rui Fernandes,Cup final,Panaji,45*,30,6\n');
  expect(await sendFile(right, false)).toMatchObject({ added: 1, saved: false, problems: [] });
  expect((await profileOf(id)).scores).toEqual([]);
  expect(await sendFile(right, true)).toMatchObject({ added: 1, saved: true });
  const after = await profileOf(id);
  expect(after).toMatchObject({ career: { matches: 1, runs: 45, notOut: 1 }, scores: [{ matchId: null, title: 'Cup final', against: 'Panaji', runs: 45, out: '' }] });
  expect(await (await getFile('scores')).text()).toContain('Cup final');
  expect(await deleteScore(id, (await uploadedScores(id))[0]!.id)).toEqual([]);

  await deletePlayer(second);
  await deleteTeam(team);
  await expect(profileOf(id)).rejects.toMatchObject({ status: 404 });
  expect((await allTeams()).some((club) => club.id === team)).toBe(false);
});

it('has an owner look after a team', async () => {
  const [first, second] = [clubs[0]!, clubs[1]!];
  const { owners, password, emailed } = await addOwner(first.id, 'owner@example.com', 'Olga');
  expect(owners).toMatchObject([{ email: 'owner@example.com', name: 'Olga' }]);
  expect(emailed).toBe(false); // there is no key for that in the tests
  expect((await signIn('owner@example.com', password!)).role).toBe('owner');
  try {
    expect(await ownTeams()).toEqual([first.id]);
    const { team, matches } = await teamPage(first.id);
    expect(matches.map(({ id }) => id)).toContain('demo');
    expect((await editTeam(team.id, team.name, team.short, { details: { ...team.details, city: 'Ratnagiri' } })).team.details.city).toBe('Ratnagiri');
    const refused = async (action: Promise<unknown>) => (await action.then(() => null, (err: ApiError) => err.status)) === 403;
    expect(await Promise.all([editTeam(second.id, 'Mine', 'MIN'), ownersOf(first.id), deleteTeam(first.id), deletePlayer(second.players[0]!.id)].map(refused))).toEqual([true, true, true, true]);
    await expect(setLineup(first.id, 'demo')).rejects.toMatchObject({ status: 422 }); // it has started
  } finally {
    await signIn(admin.email, admin.password);
  }
  expect(await removeOwner(first.id, owners[0]!.id)).toEqual([]);
});

it('keeps a fan up to date through a match that is scored by hand', async () => {
  const { settings: { id }, match } = await addMatch(settingsOf(draft({ note: 'Toss at seven' }), null));
  const fan = watch(id);
  await until(() => fan.view().status === 'live');
  expect(fan.view()).toMatchObject({ play: { phase: 'upcoming', note: 'Toss at seven', repeats: false }, state: { seq: 0 }, balls: [] });

  let now: Details = await setPhase(id, 'live');
  await until(() => fan.view().play!.phase === 'live');
  expect(fan.view().play!.note).toBe('');
  const [striker, partner] = match.teams[0].players.map(({ name }) => name);
  const [one, two] = match.teams[1].players.filter(({ bowls }) => bowls).map(({ name }) => name);
  const score = async (play: Partial<Play>) => (now = await scoreBall(id, now.state.seq, { ...dot, bowler: one!, ...play }));

  await expect(scoreBall(id, 0, { ...dot, bowler: striker! })).rejects.toMatchObject({ status: 422 });
  await score({ runs: 4 });
  await score({ extra: 'wide', runs: 1 });
  expect(now.ball).toMatchObject({ batter: striker, runs: 2, extra: 'wide', shot: null, speed: 0 });
  await until(() => fan.view().state!.seq === now.state.seq);
  expect(fan.view().state).toEqual(now.state);
  expect(fan.view().balls).toHaveLength(2);
  await expect(scoreBall(id, 1, dot)).rejects.toMatchObject({ status: 409 }); // a second tap

  await score({ wicket: { kind: 'runout', player: partner!, fielder: two! } });
  now = await undoBall(id, now.state.seq);
  await until(() => fan.view().state!.seq === now.state.seq);
  expect(fan.view().state).toEqual(now.state);
  expect(fan.view().state!.innings[0]).toMatchObject({ runs: 6, wickets: 0 });
  expect(fan.view().balls.map(({ runs }) => runs)).toEqual([2, 4]);
  await score({ runs: 1 }); // and it goes on from there
  await until(() => fan.view().balls.length === 3);
  expect(fan.view().state).toEqual(now.state);

  // A fan who comes back after all that has the same scoreboard.
  const late = watch(id);
  await until(() => late.view().status === 'live');
  expect(late.view().state).toEqual(fan.view().state);

  await setPhase(id, 'paused', 'Rain');
  await until(() => fan.view().play!.phase === 'paused');
  expect(fan.view().play!.note).toBe('Rain');
  await until(() => fan.heard.includes('beat')); // quiet, but alive
  expect(fan.view()).toMatchObject({ status: 'live', failures: 0 });

  // Settings can change meanwhile, and the fan sees that too.
  const was = await oneMatch(id);
  const next = await editMatch(id, settingsOf({ ...draft(), title: 'The Final', overs: '3' }, was));
  expect(next.match.teams.map((team) => team.id)).toEqual(['kok', 'dec']);
  await until(() => fan.view().match!.title === 'The Final');
  expect(fan.view()).toMatchObject({ match: { overs: 3 }, state: { innings: [{ runs: 7 }] } });
  await expect(editMatch(id, settingsOf(draft(), was))).rejects.toMatchObject({ status: 409 }); // somebody else was first

  await editMatch(id, { shown: false });
  await until(() => fan.view().play!.phase === 'off');
  await editMatch(id, { shown: true });
  await until(() => fan.view().play!.phase === 'paused');
  expect(fan.heard.filter((type) => type === 'ready')).toHaveLength(1); // all of it on one connection
}, 30_000);

it('lets a moderator touch only the matches they were given', async () => {
  const { settings: { id } } = await addMatch(settingsOf(draft(), null));
  const { moderators, password } = await addModerator('helper@example.com', 'Helper', [id]);
  expect(moderators).toMatchObject([{ email: 'helper@example.com', matches: [id] }]);
  await signIn('helper@example.com', password!);
  try {
    expect((await allMatches()).map((match) => match.id)).toEqual([id]);
    expect((await setPhase(id, 'live')).settings.phase).toBe('live');
    const refused = async (action: Promise<unknown>) => (await action.then(() => null, (err: ApiError) => err.status)) === 403;
    expect(await Promise.all([setPhase('demo', 'paused'), editMatch(id, { shown: false }), addMatch(settingsOf(draft(), null)), giveMatches(moderators[0]!.id, ['demo'])].map(refused))).toEqual([true, true, true, true]);
    // What the form sends is allowed: it leaves the switch alone.
    const was = await oneMatch(id);
    expect((await editMatch(id, settingsOf(draft({ venue: 'New Ground' }), was))).settings.venue).toBe('New Ground');
  } finally {
    await signIn(admin.email, admin.password);
  }
});

it('offers the scorer only what the rules allow', async () => {
  const { settings: { id } } = await addMatch(settingsOf(draft(), null));
  const start = await setPhase(id, 'live');
  const [one, two] = start.match.teams[1].players.filter(({ bowls }) => bowls).map(({ name }) => name) as [string, string];
  const page = (data: Details) => renderToStaticMarkup(<Scorer data={data} put={() => {}} />).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  expect(page(start)).toMatch(/Over 1, ball 1 .*on strike.*Who bowls over 1\?/);
  expect(page(start)).not.toContain('Tap the runs');

  let now = await scoreBall(id, 0, { ...dot, bowler: one, extra: 'noball' });
  expect(page(now)).toMatch(/ball 1 .*This is a free hit.*Wide.*Tap the runs/);
  expect(page(now)).not.toContain('Who bowls');
  for (let i = 0; i < 6; i++) now = await scoreBall(id, now.state.seq, dot);
  const over = page(now);
  expect(over).toContain('Who bowls over 2?');
  expect(over).not.toContain(one); // not two overs in a row
  expect(over).toContain(two);
  for (let i = 0; i < 6; i++) now = await scoreBall(id, now.state.seq, { ...dot, bowler: two });
  // The chase: the other side bats, and the first one bowls.
  expect(page(now)).toMatch(/Second innings .*Aarush Bodhan.*Who bowls over 1\?.*Neel Kadam/);
});

const summary = (id: string, more: Partial<MatchSummary> = {}): MatchSummary => ({
  id, title: `Match ${id}`, venue: 'Test Ground', overs: 20, status: 'live', lastSeq: 1, result: null, first: null, startsAt: null, note: '',
  teams: [{ id: 'a', name: 'Alphas', short: 'ALP' }, { id: 'b', name: 'Betas', short: 'BET' }],
  score: { batting: 'a', innings: 1, runs: 12, wickets: 1, balls: 9, overs: '1.3' }, ...more,
});

it('lists the matches by what they are doing', async () => {
  const chase = { score: { batting: 'b', innings: 2, runs: 50, wickets: 2, balls: 60, overs: '10.0' }, first: { batting: 'a', innings: 1, runs: 99, wickets: 9, balls: 120, overs: '20.0' } };
  const list = [
    summary('1', { status: 'finished', result: 'Alphas won by 49 runs', ...chase }),
    summary('2', { status: 'upcoming', startsAt: '2031-05-07T14:00:00Z' }),
    summary('3', { status: 'upcoming', startsAt: '2031-05-06T14:00:00Z' }),
    summary('4', { status: 'paused', note: 'Rain' }),
    summary('5', chase),
  ];
  const page = (matches: MatchSummary[] | null, failed = false) =>
    renderToStaticMarkup(<MatchesScreen matches={matches} failed={failed} retry={() => {}} watching="4" onWatch={() => {}} />).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  expect(page(list)).toMatch(/Live now .*Match 4 .*Paused: Rain Watching .*Match 5 .*Alphas 99\/9 \(20\.0\) Betas 50\/2 \(10\.0\) .*Need 50 from 60 balls .*Coming up .*Match 3 .*Starts .*Match 2 .*Finished .*won by 49 runs/);
  expect(page([])).toContain('There is no match at the moment');
  expect(page(null)).toContain('Loading the matches');
  expect(page(null, true)).toContain('We can’t load the matches');
  expect(standing(summary('1', { status: 'finished' }))).toBe('Ended early');
  await refreshMatches(); // the real list has everything that this one uses
  const { matches } = (await (await fetch('/api/matches')).json()) as { matches: MatchSummary[] };
  expect(page(matches)).not.toMatch(/undefined|NaN|\bnull\b/);
});

it('opens the demo, or else a match that is played', () => {
  expect(firstChoice([summary('x'), summary('demo')])).toBe('demo');
  expect(firstChoice([summary('y', { status: 'upcoming' }), summary('x')])).toBe('x');
  expect(firstChoice([summary('y', { status: 'upcoming' })])).toBe('y');
  expect(firstChoice([])).toBeUndefined();
});

it('asks for a team only if it has to', () => {
  const [a, b] = SQUADS.map((squad) => ({ ...squad, id: squad.short.toLowerCase() }));
  const c = { ...SQUADS[2]!, id: 'kav' };
  const demo = { id: 'demo', teams: [a!, b!] as [typeof a & object, typeof b & object] };
  const other = { id: 'other', teams: [b!, c] as [typeof b & object, typeof c] };
  expect(teamIn(demo, [])).toBeNull();
  expect(teamIn(demo, [['demo', 'kok']])).toBe('kok');
  expect(teamIn(other, [['demo', 'kok']])).toBeNull(); // their team does not play here
  expect(teamIn(other, [['demo', 'dec']])).toBe('dec'); // and here it does
  expect(teamIn(other, [['demo', NEUTRAL]])).toBe(NEUTRAL);
  expect(teamIn(demo, [['demo', 'dec'], ['other', 'kav']])).toBe('dec');
  expect(teamIn(demo, [['demo', 'gone']])).toBeNull(); // the admin has put in other teams
});
