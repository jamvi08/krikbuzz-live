import { useState } from 'react';
import { PHASES, when } from '../matches.ts';
import { heading, TeamScores } from '../MatchesScreen.tsx';
import { allMatches, editMatch, type Managed } from './api.ts';
import { Loading, Sure, Switch, useAction, usePolled } from './parts.tsx';

/** All matches, each with a switch that decides whether fans can see it. */
export function MatchList({ admin, say }: { admin: boolean; say: (text: string) => void }) {
  const { data: matches, error, reload } = usePolled(allMatches, 4000);
  if (!matches) return <Loading error={error} retry={reload} />;
  return (
    <>
      <div className="admin__head">
        <h1>{admin ? 'Matches' : 'Your matches'}</h1>
        {admin && (
          <a className="btn btn--primary" href="#admin/new">
            New match
          </a>
        )}
      </div>
      {matches.length === 0 && <p className="lede">The admin has not given you a match yet.</p>}
      <ul className="fixtures">
        {matches.map((match) => (
          <Row key={match.id} match={match} admin={admin} reload={reload} say={say} />
        ))}
      </ul>
      {admin && <p className="note">Switched off, a match is gone for fans, but nothing is lost: switch it on and it carries on.</p>}
    </>
  );
}

/** "Live, plays by itself, 12 watching" */
export const inShort = ({ phase, scoring, startsAt, fans, shown }: Managed) =>
  [
    phase === 'upcoming' ? (startsAt ? `Starts ${when(startsAt)}` : 'Not started') : PHASES[phase],
    scoring === 'manual' ? 'scored by hand' : 'plays by itself',
    shown ? `${fans} watching` : 'hidden from fans',
  ].join(', ');

function Row({ match, admin, reload, say }: { match: Managed; admin: boolean; reload: () => Promise<void>; say: (text: string) => void }) {
  const { id, title, demo, shown } = match;
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState(false);
  const show = (next: boolean) =>
    run(async () => {
      await editMatch(id, { shown: next });
      setAsking(false);
      say(`${title} is ${next ? 'on' : 'off'}`);
      await reload();
    });
  return (
    <li className="managed">
      <a className="fixture" href={`#admin/match/${id}`}>
        <span className="fixture__title">{demo ? `Demo match, ${heading(match)}` : heading(match)}</span>
        <TeamScores match={match} />
        <span className="fixture__foot">{inShort(match)}</span>
      </a>
      {admin && (
        <Switch
          on={shown}
          label={`Show ${demo ? 'the demo match' : title} to fans`}
          busy={busy}
          onChange={(next) => (demo && !next ? setAsking(true) : void show(next))}
        />
      )}
      {asking && (
        <Sure
          question="Automatic tests, and whoever opens the app for the first time, look for the demo match. Switch it off?"
          yes="Switch off"
          busy={busy}
          onYes={() => void show(false)}
          onNo={() => setAsking(false)}
        />
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}
