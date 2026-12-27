import './admin.css';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { User } from '../session.ts';
import { ownTeams } from './api.ts';
import { Files } from './Files.tsx';
import { MatchForm } from './MatchForm.tsx';
import { MatchList } from './MatchList.tsx';
import { MatchPage } from './MatchPage.tsx';
import { People } from './People.tsx';
import { PlayerPage } from './PlayerForm.tsx';
import { TeamPage, Teams } from './Teams.tsx';

/**
 * The portal of the admin, the moderators and the owners of teams. Its pages have addresses of
 * their own:
 *   #admin                  all matches
 *   #admin/new[/<id>]       a new match, or a copy of one
 *   #admin/match/<id>       running and scoring a match
 *   #admin/edit/<id>        its settings
 *   #admin/people           the moderators
 *   #admin/teams            all teams
 *   #admin/team/<id>        one team, its players and its owners
 *   #admin/player/<id>      one player
 *   #admin/files            many players or past scores from a CSV file
 */
const usePath = () =>
  useSyncExternalStore(
    (changed) => {
      window.addEventListener('hashchange', changed);
      return () => window.removeEventListener('hashchange', changed);
    },
    () => location.hash,
  );

export default function Admin({ user, say }: { user: User | null; say: (text: string) => void }) {
  const path = usePath();
  const [, page = '', id = ''] = path.split('/');
  const shown = useRef(path);
  useEffect(() => {
    if (shown.current === path) return;
    shown.current = path;
    window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true }); // the link that was tapped is gone
  }, [path]);

  const own = useOwnTeams(user, path);

  if (!user || user.role === 'fan') {
    return (
      <section className="notice">
        <h1>Only for the people who run matches and teams</h1>
        <p>{user ? 'Ask the admin to make you a moderator, or the owner of a team.' : 'Sign in as the admin, a moderator or the owner of a team.'}</p>
        <a className="btn btn--primary" href={user ? '#live' : '#account'}>
          {user ? 'Back to the match' : 'Sign in'}
        </a>
      </section>
    );
  }
  const admin = user.role === 'admin';
  const owner = user.role === 'owner'; // of a team, and nothing else
  const part = page === 'people' && admin ? page : owner || ['teams', 'team', 'player', 'files'].includes(page) ? 'teams' : 'matches';
  return (
    <div className="admin">
      {(admin || (!owner && !!own?.length)) && (
        <nav className="subnav" aria-label="Admin portal">
          <a href="#admin" aria-current={part === 'matches' ? 'page' : undefined}>
            Matches
          </a>
          <a href="#admin/teams" aria-current={part === 'teams' ? 'page' : undefined}>
            {admin ? 'Teams' : own?.length === 1 ? 'Your team' : 'Your teams'}
          </a>
          {admin && (
            <a href="#admin/people" aria-current={part === 'people' ? 'page' : undefined}>
              Moderators
            </a>
          )}
        </nav>
      )}
      {page === 'people' && admin ? (
        <People />
      ) : page === 'team' && (admin || !own || own.includes(id)) ? (
        <TeamPage key={id} id={id} admin={admin} alone={own?.length === 1} say={say} />
      ) : page === 'player' ? (
        <PlayerPage key={id} id={id} admin={admin} own={own} say={say} />
      ) : page === 'files' && admin ? (
        <Files say={say} />
      ) : page === 'new' && admin ? (
        <MatchForm key={path} copyOf={id} say={say} />
      ) : part === 'teams' ? (
        <Teams admin={admin} say={say} />
      ) : page === 'edit' && id ? (
        <MatchForm key={path} edit={id} say={say} />
      ) : page === 'match' && id ? (
        <MatchPage key={id} id={id} admin={admin} say={say} />
      ) : (
        <MatchList admin={admin} say={say} />
      )}
    </div>
  );
}

/** The ids of the teams that somebody looks after, once we know. The admin looks after all, and does not need this. */
function useOwnTeams(user: User | null, path: string) {
  const [own, setOwn] = useState<string[] | null>(null);
  const asks = user?.role === 'moderator' || user?.role === 'owner';
  useEffect(() => {
    if (asks) ownTeams().then(setOwn, () => {}); // the pages say so if there is no network
  }, [asks, user?.id, path]); // the admin can give them another one at any time
  return own;
}
