import type { ReactNode } from 'react';
import { initials, photoOf } from './players.ts';
import type { MatchInfo } from './types.ts';

/** A small picture of a player or a team, or their first letters. The name is always next to it. */
export function Face({ name, photo, big = false }: { name: string; photo?: string; big?: boolean }) {
  return (
    <span className={`face${big ? ' face--big' : ''}`} aria-hidden="true">
      {photo ? <img src={photoOf(photo)} alt="" loading={big ? 'eager' : 'lazy'} decoding="async" /> : initials(name)}
    </span>
  );
}

/** A name that leads to the page of the player, if they have one. */
export function Who({ match, name, children }: { match: MatchInfo; name: string; children?: ReactNode }) {
  const id = match.teams.flatMap(({ players }) => players).find((player) => player.name === name)?.id;
  if (!id) return children ?? name;
  return (
    <a className="who" href={`#player/${id}`}>
      {children ?? name}
    </a>
  );
}
