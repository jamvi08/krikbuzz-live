import { request } from '../session.ts';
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
