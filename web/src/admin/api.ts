import type { Club, Person, Profile, Score, TeamDetails, TeamPage } from '../players.ts';
import { request, requestFile } from '../session.ts';
import type { Ball, Extra, MatchInfo, MatchState, MatchSummary, Phase, Team, WicketKind } from '../types.ts';

/** What the portal asks of the server. The server decides who may do what; this only shows it. */

export type Scoring = 'auto' | 'manual';
export type Pitch = '' | 'batting' | 'bowling';

/** A match with everything staff can see and set about it. */
export interface Managed extends MatchSummary {
  /** The same as `status`, but also while the match is switched off. */
  phase: Exclude<Phase, 'off'>;
  shown: boolean;
  /** This is the demo match, which always plays by itself. */
  demo: boolean;
  scoring: Scoring;
  repeats: boolean;
  /** Between two balls. 0 is the usual speed. */
  intervalMs: number;
  pitch: Pitch;
  /** The id of the stronger team, or empty. */
  favourite: string;
  /** Goes up with every change by staff. */
  version: number;
  /** Watching at the moment. */
  fans: number;
}

export interface Details {
  settings: Managed;
  match: MatchInfo;
  state: MatchState;
  /** The last few balls, oldest first. */
  recent: Ball[];
  /** The one that was just scored. */
  ball: Ball | null;
}

/** What is left out stays as it is. */
export interface Settings {
  title: string;
  venue: string;
  overs: number;
  /** The first one bats first. Without an id, a team gets one from its short name. */
  teams: (Omit<Team, 'id'> & { id?: string })[];
  scoring: Scoring;
  repeats: boolean;
  intervalMs: number;
  pitch: Pitch;
  favourite: string;
  /** Empty for no set time. */
  startsAt: string;
  note: string;
  shown: boolean;
  /** The one that was changed: if there is a newer one, nothing happens. */
  version: number;
}

/** What a scorer says about a ball. */
export interface Play {
  bowler: string;
  extra: Extra | '';
  runs: number;
  wicket: { kind: WicketKind; player: string; fielder: string } | null;
}

export interface Moderator {
  id: string;
  email: string;
  name: string;
  /** The ids of the matches they may change. */
  matches: string[];
}
interface People {
  moderators: Moderator[];
  /** Of an account that was just created. It cannot be read again. */
  password?: string;
}

const at = (id: string, what = '') => `/api/admin/matches/${encodeURIComponent(id)}${what}`;

export const allMatches = () => request<{ matches: Managed[] }>('GET', '/api/admin/matches').then(({ matches }) => matches);
export const oneMatch = (id: string) => request<Details>('GET', at(id));
export const addMatch = (settings: Partial<Settings>) => request<Details>('POST', '/api/admin/matches', settings);
export const editMatch = (id: string, settings: Partial<Settings>) => request<Details>('PATCH', at(id), settings);
export const setPhase = (id: string, phase: Phase, note?: string) => request<Details>('POST', at(id, '/phase'), { phase, note });
/** `seq` is the last ball the scorer has seen, so that a second tap does not count twice. */
export const scoreBall = (id: string, seq: number, play: Play) => request<Details>('POST', at(id, '/ball'), { seq, play });
/** Only for a match that plays by itself. */
export const bowlNow = (id: string) => request<Details>('POST', at(id, '/ball'), {});
export const undoBall = (id: string, seq: number) => request<Details>('POST', at(id, '/undo'), { seq });
export const deleteMatch = (id: string) => request('DELETE', at(id));

export const allModerators = () => request<People>('GET', '/api/admin/moderators').then(({ moderators }) => moderators);
export const addModerator = (email: string, name: string, matches: string[]) =>
  request<People>('POST', '/api/admin/moderators', { email, name, matches });
export const giveMatches = (id: string, matches: string[]) =>
  request<People>('PUT', `/api/admin/moderators/${id}`, { matches }).then(({ moderators }) => moderators);
export const removeModerator = (id: string) =>
  request<People>('DELETE', `/api/admin/moderators/${id}`).then(({ moderators }) => moderators);

/** What is wrong in a file, and where: the headings are line 1. */
export interface Problem {
  line: number;
  text: string;
}
/** What a file did or, before it is saved, would do. */
export interface Report {
  kind: 'players' | 'scores';
  lines: number;
  added: number;
  changed: number;
  same: number;
  newTeams: string[];
  /** Columns that become details of their own. */
  extra: string[];
  /** Columns that we do nothing with. */
  ignored: string[];
  problems: Problem[];
  saved: boolean;
}

interface Clubs {
  teams: Club[];
  /** The ids of those that you look after. Missing for the admin, who can change all of them. */
  own?: string[];
  /** Of what was just added. */
  id: string;
}
const club = (id: string, what = '') => `/api/admin/teams/${encodeURIComponent(id)}${what}`;
const person = (id: string, what = '') => `/api/admin/players/${encodeURIComponent(id)}${what}`;

export const ownTeams = () => request<Clubs>('GET', '/api/admin/teams').then(({ own }) => own ?? []);
export const allTeams = () => request<Clubs>('GET', '/api/admin/teams').then(({ teams }) => teams);
export const addTeam = (name: string, short: string) => request<Clubs>('POST', '/api/admin/teams', { name, short });
/** What is left out stays as it is. */
interface TeamChange {
  /** The ids of the players as they bat. */
  order?: string[];
  /** The ids of those in the eleven. */
  playing?: string[];
  details?: TeamDetails;
}
export const editTeam = (id: string, name: string, short: string, change: TeamChange = {}) => request<TeamPage>('PATCH', club(id), { name, short, ...change });
/** The eleven of the team plays in a match that has not started. */
export const setLineup = (id: string, match: string) => request<TeamPage>('POST', club(id, '/lineup'), { match });
export const deleteTeam = (id: string) => request('DELETE', club(id));
export const addPlayer = (player: Pick<Person, 'teamId' | 'name' | 'role' | 'bowls'>) => request<TeamPage & { id: string }>('POST', '/api/admin/players', player);
export const editPlayer = (player: Person) => request<Profile>('PUT', person(player.id), player);
export const deletePlayer = (id: string) => request('DELETE', person(id));

/** Of a player or a team. Without a picture, it takes away the one there is. */
export const setPhoto = (of: 'players' | 'teams', id: string, jpeg: Blob | null) =>
  request<{ photo: string }>(jpeg ? 'PUT' : 'DELETE', `/api/admin/${of}/${encodeURIComponent(id)}/photo`, jpeg ?? undefined).then(({ photo }) => photo);

/** Only what came from files. */
export const uploadedScores = (id: string) => request<{ scores: Score[] }>('GET', person(id, '/scores')).then(({ scores }) => scores);
export const deleteScore = (id: string, score: number) => request<{ scores: Score[] }>('DELETE', person(id, `/scores/${score}`)).then(({ scores }) => scores);

/** Without `save` it only says what would happen. */
export const sendFile = (file: Blob, save: boolean) => request<Report>('POST', `/api/admin/files${save ? '?save=1' : ''}`, file);
export const getFile = (kind: Report['kind']) => requestFile(`/api/admin/files/${kind}`);

export interface Owner {
  id: string;
  email: string;
  name: string;
}
export interface Hired {
  owners: Owner[];
  /** Of an account that was just created. It cannot be read again. */
  password?: string;
  /** We have sent them an email about it. */
  emailed: boolean;
}
export const ownersOf = (id: string) => request<Hired>('GET', club(id, '/owners')).then(({ owners }) => owners);
export const addOwner = (id: string, email: string, name: string) => request<Hired>('POST', club(id, '/owners'), { email, name });
export const removeOwner = (id: string, user: string) => request<Hired>('DELETE', club(id, `/owners/${encodeURIComponent(user)}`)).then(({ owners }) => owners);
