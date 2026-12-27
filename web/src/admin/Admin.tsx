import './admin.css';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { User } from '../session.ts';
import { Files } from './Files.tsx';
import { MatchForm } from './MatchForm.tsx';
import { MatchList } from './MatchList.tsx';
import { MatchPage } from './MatchPage.tsx';
import { People } from './People.tsx';
import { PlayerPage } from './PlayerForm.tsx';
import { TeamPage, Teams } from './Teams.tsx';

/**
 * The admin portal. Its pages have addresses of their own:
 *   #admin                  all matches
 *   #admin/new[/<id>]       a new match, or a copy of one
 *   #admin/match/<id>       running and scoring a match
 *   #admin/edit/<id>        its settings
 *   #admin/people           the moderators
 *   #admin/teams            all teams
 *   #admin/team/<id>        one team and its players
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

  if (!user || user.role === 'fan') {
    return (
      <section className="notice">
        <h1>Only for the people who run the matches</h1>
        <p>{user ? 'Ask the admin to make you a moderator.' : 'Sign in as the admin or as a moderator.'}</p>
        <a className="btn btn--primary" href={user ? '#live' : '#account'}>
          {user ? 'Back to the match' : 'Sign in'}
        </a>
      </section>
    );
  }
  const admin = user.role === 'admin';
  const part = page === 'people' ? page : ['teams', 'team', 'player', 'files'].includes(page) ? 'teams' : 'matches';
  return (
    <div className="admin">
      {admin && (
        <nav className="subnav" aria-label="Admin portal">
          <a href="#admin" aria-current={part === 'matches' ? 'page' : undefined}>
            Matches
          </a>
          <a href="#admin/teams" aria-current={part === 'teams' ? 'page' : undefined}>
            Teams
          </a>
          <a href="#admin/people" aria-current={part === 'people' ? 'page' : undefined}>
            Moderators
          </a>
        </nav>
      )}
      {page === 'people' && admin ? (
        <People />
      ) : page === 'teams' && admin ? (
        <Teams say={say} />
      ) : page === 'team' && admin ? (
        <TeamPage key={id} id={id} say={say} />
      ) : page === 'player' && admin ? (
        <PlayerPage key={id} id={id} say={say} />
      ) : page === 'files' && admin ? (
        <Files say={say} />
      ) : page === 'new' && admin ? (
        <MatchForm key={path} copyOf={id} say={say} />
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
