import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Face } from './Face.tsx';
import type { LiveView } from './live.ts';
import { when } from './matches.ts';
import {
  ageOf, allClubs, batting, bowling, careerOf, dayOf, olderScores, profileOf, rightNow, ROLES, type Club, type Person, type Profile, type Score,
} from './players.ts';
import { plural } from './scoring.ts';
import { ApiError } from './session.ts';

/** Loads something for as long as the page shows it. `again` changes when it may be different. */
function useLoaded<T>(load: () => Promise<T>, again: unknown) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let gone = false;
    load().then(
      (next) => {
        if (gone) return;
        setData(next);
        setError(null);
      },
      (err: ApiError) => gone || setError(err),
    );
    return () => void (gone = true);
  }, [again, turn]);
  return { data, setData, error, retry: () => setTurn(turn + 1) };
}

/** Whether they came from another page of the app, so that there is one to go back to. */
let moved = false;
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => (moved = true), { once: true });

const Back = () => (
  <button className="link" type="button" onClick={() => (moved ? history.back() : void (location.hash = '#live'))}>
    Back
  </button>
);

function Missing({ error, retry, what }: { error: ApiError | null; retry: () => void; what: string }) {
  if (!error) {
    return (
      <div role="status">
        <p className="visually-hidden">Loading {what}</p>
        <div className="skel skel--bio" />
        <div className="skel skel--row" />
        <div className="skel skel--row" />
      </div>
    );
  }
  return (
    <section className="notice" role="alert">
      <h1>{error.status === 404 ? `We do not know this ${what}` : `We can’t load this ${what}`}</h1>
      <p>{error.status === 404 ? 'The page may have been taken off, or the link is wrong.' : 'Check your connection, then try again.'}</p>
      {error.status !== 404 && (
        <button className="btn" type="button" onClick={retry}>
          Try again
        </button>
      )}
    </section>
  );
}

/** Who a player is, and what they did in every match. */
export function PlayerScreen({ id, view }: { id: string; view: LiveView }) {
  const plays = view.match?.teams.some(({ players }) => players.some((player) => player.id === id));
  // Once the match is over it counts too.
  const matches = plays && view.state ? view.state.loop + (view.state.result ? 1 : 0) : 0;
  const { data, setData, error, retry } = useLoaded(() => profileOf(id), matches);
  if (!data) {
    return (
      <div className="bio">
        <Back />
        <Missing error={error} retry={retry} what="player" />
      </div>
    );
  }
  const { player, team, career, scores, more } = data;
  const now = rightNow(view.match, view.state, id);
  const parts = careerOf(career);
  return (
    <article className="bio">
      <Back />
      <header className="bio__head">
        <Face big name={player.name} photo={player.photo} />
        <div>
          <h1>{player.name}</h1>
          <p>
            {ROLES[player.role]}
            <a href={`#team/${team.id}`}>{team.name}</a>
          </p>
        </div>
      </header>
      {now && (
        <p className="bio__now">
          In the match that is on: <strong>{now}</strong>
        </p>
      )}
      <div className="bio__parts">
        <div>
          {player.about && <p className="bio__about">{player.about}</p>}
          <Details player={player} />
          <section className="block" aria-labelledby="career-title">
            <h2 id="career-title">Career</h2>
            {career.matches === 0 ? (
              <p className="note">No match yet. The first one counts as soon as it ends.</p>
            ) : (
              <>
                <p className="note">{plural(career.matches, 'match').replace('matchs', 'matches')}, added up from the scorecards.</p>
                {parts.map(({ title, figures }) => (
                  <section className="career" key={title} aria-label={title}>
                    <h3>{title}</h3>
                    <dl>
                      {figures.map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                ))}
              </>
            )}
          </section>
        </div>
        {scores.length > 0 && (
          <Played
            key={scores[0]!.id}
            scores={scores}
            more={more}
            older={async (before) => {
              const next = await olderScores(id, before);
              setData((known) => known && { ...known, scores: [...known.scores, ...next.scores], more: next.more });
            }}
          />
        )}
      </div>
    </article>
  );
}

function Details({ player }: { player: Person }) {
  const { born, home, bats, style, bowls, shirt, facts } = player;
  const list: [string, ReactNode][] = [];
  if (born) list.push(['Born', `${dayOf(born)} (${ageOf(born)})`]);
  if (home) list.push(['From', home]);
  if (bats) list.push(['Bats', bats === 'left' ? 'Left-handed' : 'Right-handed']);
  if (style || bowls) list.push(['Bowls', style || (bowls === 'pace' ? 'Pace' : 'Spin')]);
  if (shirt !== null) list.push(['Shirt', `No. ${shirt}`]);
  for (const { label, value } of facts) list.push([label, value]);
  if (!list.length) return null;
  return (
    <dl className="details">
      {list.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Played({ scores, more, older }: Pick<Profile, 'scores' | 'more'> & { older: (before: number) => Promise<void> }) {
  const [state, setState] = useState<'' | 'busy' | 'failed'>('');
  const load = async () => {
    if (state === 'busy') return;
    setState('busy');
    setState(await older(scores.at(-1)!.id).then(() => '' as const, () => 'failed' as const));
  };
  return (
    <section className="block" aria-labelledby="played-title">
      <h2 id="played-title">Match by match</h2>
      <ol className="played">
        {scores.map((score) => (
          <Line key={score.id} score={score} />
        ))}
      </ol>
      {more && (
        <button className="btn" type="button" aria-disabled={state === 'busy'} onClick={() => void load()}>
          {state === 'busy' ? 'Loading' : 'Show older matches'}
        </button>
      )}
      <p className="form__error" role="alert">
        {state === 'failed' && 'That did not load. Try again.'}
      </p>
    </section>
  );
}

function Line({ score }: { score: Score }) {
  const { matchId, at, title, against, result, runs, bowled, catches, stumpings, runOuts, out } = score;
  const fielding = [catches && plural(catches, 'catch').replace('catchs', 'catches'), stumpings && plural(stumpings, 'stumping'), runOuts && plural(runOuts, 'run out')].filter(Boolean);
  // Most matches are only named after the two teams, and one of them is in the line above.
  const named = title.includes(against) ? '' : title;
  return (
    <li>
      <div className="played__match">
        <p>{against ? `v ${against}` : title}</p>
        <small>{[matchId ? when(at) : dayOf(at), against && named, result].filter(Boolean).join('. ')}</small>
      </div>
      <div className="played__did">
        {runs !== null && (
          <p>
            {batting(score)}
            <span className="visually-hidden">{out ? `, ${out}` : ', not out'}</span>
          </p>
        )}
        {bowled !== null && <p>{bowling(score)}</p>}
        {fielding.length > 0 && <small>{fielding.join(', ')}</small>}
        {runs === null && bowled === null && !fielding.length && <small>Did not bat</small>}
      </div>
    </li>
  );
}

/** Everybody who can play for a team. */
export function TeamScreen({ id }: { id: string }) {
  const { data, error, retry } = useLoaded(() => allClubs().then((clubs) => clubs.find((club) => club.id === id) ?? Promise.reject(new ApiError(404, ''))), id);
  if (!data) {
    return (
      <div className="bio">
        <Back />
        <Missing error={error} retry={retry} what="team" />
      </div>
    );
  }
  return (
    <article className="bio bio--team">
      <Back />
      <header className="bio__head">
        <Face big name={data.name} photo={data.photo} />
        <div>
          <h1>{data.name}</h1>
          <p>{plural(data.players.length, 'player')}</p>
        </div>
      </header>
      <Mates club={data} />
    </article>
  );
}

function Mates({ club: { players } }: { club: Club }) {
  return (
    <ul className="mates">
      {players.map(({ id, name, role, photo, shirt }) => (
        <li key={id}>
          <a href={`#player/${id}`}>
            <Face name={name} photo={photo} />
            <span>
              {name}
              <small>{ROLES[role]}</small>
            </span>
            {shirt !== null && <strong aria-label={`Shirt number ${shirt}`}>{shirt}</strong>}
          </a>
        </li>
      ))}
    </ul>
  );
}
