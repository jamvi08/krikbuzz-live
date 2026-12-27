import './admin.css';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { User } from '../session.ts';
import { MatchForm } from './MatchForm.tsx';
import { MatchList } from './MatchList.tsx';
import { MatchPage } from './MatchPage.tsx';
import { People } from './People.tsx';

/**
 * The admin portal. Its pages have addresses of their own:
 *   #admin                  all matches
 *   #admin/new[/<id>]       a new match, or a copy of one
 *   #admin/match/<id>       running and scoring a match
 *   #admin/edit/<id>        its settings
 *   #admin/people           the moderators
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
  return (
    <div className="admin">
      {admin && (
        <nav className="subnav" aria-label="Admin portal">
          <a href="#admin" aria-current={page === 'people' ? undefined : 'page'}>
            Matches
          </a>
          <a href="#admin/people" aria-current={page === 'people' ? 'page' : undefined}>
            Moderators
          </a>
        </nav>
      )}
      {page === 'people' && admin ? (
        <People />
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
