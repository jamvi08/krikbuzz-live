import type { Club, Mate } from '../players.ts';
import type { Player, Team } from '../types.ts';

/** The teams of a match, made from the teams there are. */

export type Squad = Omit<Team, 'id'>;

/** What a player does, in one choice. */
export const KINDS: [value: string, label: string][] = [
  ['bat', 'Batter'],
  ['wk', 'Wicket-keeper'],
  ['all pace', 'All-rounder, pace'],
  ['all spin', 'All-rounder, spin'],
  ['bowl pace', 'Bowler, pace'],
  ['bowl spin', 'Bowler, spin'],
  ['bat pace', 'Batter who bowls pace'],
  ['bat spin', 'Batter who bowls spin'],
];
export const kindOf = ({ role, bowls }: { role: string; bowls?: string }) => (bowls ? `${role} ${bowls}` : role);
export const fromKind = (kind: string) => {
  const [role, bowls] = kind.split(' ') as [Player['role'], Player['bowls']?];
  return { role, bowls };
};

const ELEVEN = 11;

/** Only what a match needs to know. */
const inMatch = ({ id, name, role, bowls }: Mate): Player => ({ id, name, role, ...(bowls && { bowls }) });

/** A side for a match: the first eleven of a team, one of them the wicket-keeper. */
export function sideOf({ name, short, players }: Club): Squad {
  const keeper = players.find(({ role }) => role === 'wk');
  const others = players.filter(({ role }) => role !== 'wk').slice(0, keeper ? ELEVEN - 1 : ELEVEN);
  return { name, short, players: players.filter((player) => player === keeper || others.includes(player)).map(inMatch) };
}

/** The team that the players of a side come from. */
export const homeOf = ({ players }: Squad, clubs: Club[]) =>
  clubs.find((club) => club.players.some(({ id }) => players.some((player) => player.id === id)));

/** Another name in the place of a player. If it is one of the team, it is that player. */
export function renamed(player: Player, name: string, home?: Club): Player {
  const known = home?.players.find((mate) => mate.name.toLowerCase() === name.toLowerCase());
  return known ? inMatch(known) : { name, role: player.role, ...(player.bowls && { bowls: player.bowls }) };
}

const blank = (kind: string): Player => {
  const { role, bowls } = fromKind(kind);
  return { name: '', role, ...(bowls && { bowls }) };
};

/** Eleven empty places, with the roles a side usually has. */
export const BLANK: Squad = {
  name: '',
  short: '',
  players: ['bat', 'bat', 'bat', 'wk', 'bat', 'all pace', 'all spin', 'bowl pace', 'bowl spin', 'bowl pace', 'bowl pace'].map(blank),
};
