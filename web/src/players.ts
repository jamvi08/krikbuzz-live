import { useEffect, useState } from 'react';
import { oversText, runRate } from './scoring.ts';
import { request } from './session.ts';
import type { MatchInfo, MatchState, Phase, Player } from './types.ts';

/** Players beyond the match that is on: who they are, and what they did in every match. */

export const ROLES: Record<Player['role'], string> = { bat: 'Batter', wk: 'Wicket-keeper', all: 'All-rounder', bowl: 'Bowler' };

/** What a list needs to know about a player. */
export interface Mate extends Player {
  id: string;
  /** The id of a picture, or empty. */
  photo: string;
  shirt: number | null;
  /** In the eleven that the next match starts with, and not on the bench. */
  playing: boolean;
}

/** A team, and everybody who can play for it. */
export interface Club {
  id: string;
  name: string;
  short: string;
  photo: string;
  players: Mate[];
}

export interface Fact {
  label: string;
  value: string;
}

/** What there is to say about a team. */
export interface TeamDetails {
  about: string;
  ground: string;
  city: string;
  coach: string;
  /** A year. */
  founded: number | null;
  /** The id of a player, or empty. */
  captain: string;
  facts: Fact[];
}

/** A match that a team plays now or will play. */
export interface TeamMatch {
  id: string;
  title: string;
  phase: Exclude<Phase, 'off'>;
  startsAt: string | null;
  /** The ids of those who play for the team in it, as they bat. */
  players: string[];
}

export interface TeamPage {
  team: Club & { details: TeamDetails };
  matches: TeamMatch[];
  /** The latest first, and only the last few. */
  results: { at: string; title: string; against: string; result: string }[];
  /** The rest were tied or ended early. */
  record: { played: number; won: number; lost: number };
}

export interface Person {
  id: string;
  teamId: string;
  name: string;
  role: Player['role'];
  bowls: '' | 'pace' | 'spin';
  photo: string;
  shirt: number | null;
  /** 1998-04-23, or empty like the others below. */
  born: string;
  home: string;
  bats: '' | 'right' | 'left';
  /** Of bowling, in words. */
  style: string;
  about: string;
  /** Whatever else there is to say. */
  facts: Fact[];
}

/** What a player did in one match. */
export interface Score {
  id: number;
  /** Null for a match that was not played here, but uploaded. Of that, only the day is known. */
  matchId: string | null;
  at: string;
  title: string;
  against: string;
  result: string;
  /** Null if they did not bat. */
  runs: number | null;
  /** Null if nobody counted. */
  balls: number | null;
  fours: number;
  sixes: number;
  /** How, or empty for not out. */
  out: string;
  /** Legal balls, or null if they did not bowl. */
  bowled: number | null;
  maidens: number;
  conceded: number;
  wickets: number;
  catches: number;
  stumpings: number;
  runOuts: number;
}

export interface Career {
  matches: number;
  innings: number;
  notOut: number;
  runs: number;
  best: number;
  bestOut: boolean;
  fifties: number;
  hundreds: number;
  fours: number;
  sixes: number;
  /** The runs of the innings in which somebody counted the balls, and those balls. */
  counted: number;
  faced: number;
  bowled: number;
  /** In how many matches they bowled. */
  spells: number;
  maidens: number;
  conceded: number;
  wickets: number;
  bestWickets: number;
  bestConceded: number;
  catches: number;
  stumpings: number;
  runOuts: number;
}

export interface Profile {
  player: Person;
  team: Omit<Club, 'players'>;
  career: Career;
  /** The latest first. */
  scores: Score[];
  /** There are older ones. */
  more: boolean;
}

export const profileOf = (id: string) => request<Profile>('GET', `/api/players/${encodeURIComponent(id)}`);
export const olderScores = (id: string, before: number) =>
  request<Pick<Profile, 'scores' | 'more'>>('GET', `/api/players/${encodeURIComponent(id)}/scores?before=${before}`);
export const teamPage = (id: string) => request<TeamPage>('GET', `/api/teams/${encodeURIComponent(id)}`);
export const allClubs = () => request<{ teams: Club[] }>('GET', '/api/teams').then(({ teams }) => teams);

/** Photos of the players of a match by their id, or null if nobody has one: then there is nothing to show. */
export function usePhotos(match: MatchInfo | null): Record<string, string> | null {
  const [photos, setPhotos] = useState<Record<string, string> | null>(null);
  const ids = match?.teams.flatMap(({ players }) => players.map(({ id }) => id ?? '')).join();
  useEffect(() => {
    if (!ids) return;
    let gone = false;
    allClubs().then(
      (clubs) => {
        const own = clubs.flatMap(({ players }) => players).filter(({ id, photo }) => photo && ids.split(',').includes(id));
        if (!gone) setPhotos(own.length ? Object.fromEntries(own.map(({ id, photo }) => [id, photo])) : null);
      },
      () => {}, // names will do
    );
    return () => void (gone = true);
  }, [ids]);
  return photos;
}

export const photoOf = (id: string) => `/api/photos/${id}.jpg`;

export const initials = (name: string) => {
  const words = name.split(' ').filter(Boolean);
  return [words[0], words.length > 1 && words.at(-1)].map((word) => (word ? [...word][0] : '')).join('').toUpperCase();
};

/** The day in words. `at` can have a time, which counts where the reader is. */
export const dayOf = (at: string) => {
  const date = new Date(at.length === 10 ? `${at}T12:00:00` : at);
  return date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
};

export function ageOf(born: string, today = new Date()): number {
  const [year, month, day] = born.split('-').map(Number) as [number, number, number];
  const had = today.getMonth() + 1 > month || (today.getMonth() + 1 === month && today.getDate() >= day);
  return today.getFullYear() - year - (had ? 0 : 1);
}

/** "45* (30)" */
export const batting = ({ runs, balls, out }: Pick<Score, 'runs' | 'balls' | 'out'>) => `${runs}${out ? '' : '*'}${balls === null ? '' : ` (${balls})`}`;
const overs = (balls: number) => (balls % 6 ? oversText(balls) : String(balls / 6));
/** "2/24 (3.2)" */
export const bowling = ({ wickets, conceded, bowled }: Pick<Score, 'wickets' | 'conceded' | 'bowled'>) => `${wickets}/${conceded} (${overs(bowled!)})`;

const DASH = '-';
const each = (total: number, of: number, times = 1) => (of ? ((total * times) / of).toFixed(2) : DASH);

/** The numbers of a career, by what they are about. A part they never did is left out. */
export function careerOf(c: Career): { title: string; figures: [label: string, value: string | number][] }[] {
  const parts: ReturnType<typeof careerOf> = [];
  if (c.innings) {
    parts.push({
      title: 'Batting',
      figures: [
        ['Runs', c.runs], ['Innings', c.innings], ['Best', `${c.best}${c.bestOut ? '' : '*'}`],
        ['Average', each(c.runs, c.innings - c.notOut)], ['Strike rate', each(c.counted, c.faced, 100)], ['50s / 100s', `${c.fifties} / ${c.hundreds}`],
        ['Fours', c.fours], ['Sixes', c.sixes], ['Not out', c.notOut],
      ],
    });
  }
  if (c.spells) {
    parts.push({
      title: 'Bowling',
      figures: [
        ['Wickets', c.wickets], ['Overs', overs(c.bowled)], ['Best', `${c.bestWickets}/${c.bestConceded}`],
        ['Economy', c.bowled ? runRate(c.conceded, c.bowled).toFixed(2) : DASH], ['Average', each(c.conceded, c.wickets)], ['Maidens', c.maidens],
      ],
    });
  }
  if (c.catches + c.stumpings + c.runOuts) {
    parts.push({ title: 'In the field', figures: [['Catches', c.catches], ['Stumpings', c.stumpings], ['Run outs', c.runOuts]] });
  }
  return parts;
}

/** What a player has done so far in the match that is on, or null if there is nothing yet. */
export function rightNow(match: MatchInfo | null, state: MatchState | null, id: string): string | null {
  const name = match?.teams.flatMap(({ players }) => players).find((player) => player.id === id)?.name;
  if (!name || !state || state.result) return null;
  const said: string[] = [];
  for (const { batters, bowlers } of state.innings) {
    const bat = batters.find((line) => line.name === name);
    const bowl = bowlers.find((line) => line.name === name);
    if (bat) said.push(batting({ runs: bat.runs, balls: bat.balls, out: bat.out ? 'out' : '' }));
    if (bowl) said.push(bowling({ wickets: bowl.wickets, conceded: bowl.runs, bowled: bowl.balls }));
  }
  return said.join(' and ') || null;
}
