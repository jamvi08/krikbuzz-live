import { useEffect, useState, type FormEvent } from 'react';
import { Face } from '../Face.tsx';
import { when } from '../matches.ts';
import { teamPage, type Mate, type TeamDetails, type TeamPage as Page } from '../players.ts';
import { plural } from '../scoring.ts';
import type { ApiError } from '../session.ts';
import { addPlayer, addTeam, allTeams, deleteTeam, editTeam, ownTeams, setLineup } from './api.ts';
import { Facts } from './Facts.tsx';
import { Owners } from './Owners.tsx';
import { Loading, Sure, useAction } from './parts.tsx';
import { Photo } from './Photo.tsx';
import { ELEVEN, fromKind, kindOf, KINDS, missing } from './teams.ts';

type Say = (text: string) => void;

/** Loads something once. A form is open on these pages, so nothing changes them from outside. */
function useOnce<T>(ask: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = () => {
    setError(null);
    ask().then(setData, setError);
  };
  useEffect(load, []);
  return { data, setData, error, load };
}

/** All teams or, for an owner, their own. With only one, that is the page. */
export function Teams({ admin, say }: { admin: boolean; say: Say }) {
  const { data: teams, error, load } = useOnce(async () => {
    const [all, own] = await Promise.all([allTeams(), admin ? null : ownTeams()]);
    return own ? all.filter(({ id }) => own.includes(id)) : all;
  });
  const [adding, setAdding] = useState(false);
  if (!teams) return <Loading error={error} retry={load} />;
  if (!admin && teams.length === 1) return <TeamPage id={teams[0]!.id} admin={false} alone say={say} />;
  if (!admin && teams.length === 0) {
    return (
      <section className="notice">
        <h1>You have no team at the moment</h1>
        <p>The admin can give you one.</p>
      </section>
    );
  }
  return (
    <>
      <div className="admin__head">
        <h1>{admin ? 'Teams' : 'Your teams'}</h1>
        {admin && (
          <a className="btn" href="#admin/files">
            Upload CSV
          </a>
        )}
      </div>
      {admin && <p className="lede">Whoever is in a team here has a page of their own. Fans get there by tapping a name.</p>}
      <ul className="mates">
        {teams.map(({ id, name, photo, players }) => (
          <li key={id}>
            <a href={`#admin/team/${id}`}>
              <Face name={name} photo={photo} />
              <span>
                {name}
                <small>{plural(players.length, 'player')}</small>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {admin && (
        <div className="after">
          {adding ? (
            <NewTeam say={say} onCancel={() => setAdding(false)} />
          ) : (
            <button className="btn btn--primary" type="button" onClick={() => setAdding(true)}>
              New team
            </button>
          )}
        </div>
      )}
    </>
  );
}

function Names({ name, short, onChange }: { name: string; short: string; onChange: (name: string, short: string) => void }) {
  return (
    <div className="setup__names">
      <div className="field">
        <label htmlFor="team-name">Team name</label>
        <input id="team-name" className="input" maxLength={40} value={name} onChange={({ target }) => onChange(target.value, short)} autoComplete="off" />
      </div>
      <div className="field">
        <label htmlFor="team-short">Short</label>
        <input id="team-short" className="input" maxLength={4} value={short} autoCapitalize="characters" onChange={({ target }) => onChange(name, target.value.toUpperCase())} autoComplete="off" />
      </div>
    </div>
  );
}

function NewTeam({ say, onCancel }: { say: Say; onCancel: () => void }) {
  const [[name, short], setNames] = useState(['', '']);
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const { id } = await addTeam(name, short);
      say(`${name.trim()} is added`);
      location.hash = `#admin/team/${id}`;
    });
  };
  return (
    <form className="sure" onSubmit={submit} noValidate aria-busy={busy}>
      <Names name={name!} short={short!} onChange={(...names) => setNames(names)} />
      <p className="form__error" role="alert">
        {error}
      </p>
      <div className="row">
        <button className="btn btn--primary" type="submit" aria-disabled={busy}>
          Add the team
        </button>
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

interface TeamProps {
  id: string;
  admin: boolean;
  /** Whoever looks at it has no other team to go back to. */
  alone: boolean;
  say: Say;
}

/** One team: who plays, what there is to say about it and, for the admin, who looks after it. */
export function TeamPage({ id, admin, alone, say }: TeamProps) {
  const { data: page, setData: put, error, load } = useOnce(() => teamPage(id));
  if (!page) {
    if (error?.status !== 404) return <Loading error={error} retry={load} />;
    return (
      <section className="notice">
        <h1>There is no such team</h1>
        <a className="btn" href="#admin/teams">
          All teams
        </a>
      </section>
    );
  }
  const { team } = page;
  return (
    <div className="setup setup--one setup--team">
      {!alone && (
        <a className="back" href="#admin/teams">
          All teams
        </a>
      )}
      <div>
        <h1>{team.name}</h1>
        <a className="back" href={`#team/${id}`}>
          See the page as a fan
        </a>
      </div>
      <div className="setup__half">
        <Photo of="teams" id={id} name={team.name} photo={team.photo} onSaved={(photo) => put({ ...page, team: { ...team, photo } })} />
        <Players page={page} put={put} />
        <NewPlayer page={page} put={put} say={say} />
      </div>
      <div className="setup__half">
        <Next page={page} put={put} />
        <Details page={page} put={put} />
        {admin && <Owners team={id} name={team.name} />}
        {admin && <Remove page={page} say={say} />}
      </div>
    </div>
  );
}

interface Part {
  page: Page;
  put: (page: Page) => void;
}

/** Who plays, in the order they bat, and who is on the bench. Every tap is saved at once. */
function Players({ page: { team }, put }: Part) {
  const { busy, error, run } = useAction();
  const eleven = team.players.filter(({ playing }) => playing);
  const bench = team.players.filter(({ playing }) => !playing);
  const ids = (list: Mate[]) => list.map(({ id }) => id);
  const save = (plays: Mate[], rest: Mate[]) => run(async () => put(await editTeam(team.id, team.name, team.short, { order: ids([...plays, ...rest]), playing: ids(plays) })));
  const up = (i: number) => {
    const order = [...eleven];
    [order[i - 1], order[i]] = [order[i]!, order[i - 1]!];
    void save(order, bench);
  };
  const problem = missing(eleven);
  const link = ({ id, name, photo, role, bowls }: Mate) => (
    <a href={`#admin/player/${id}`}>
      <Face name={name} photo={photo} />
      <span>
        {name}
        <small>{KINDS.find(([kind]) => kind === kindOf({ role, bowls }))?.[1]}</small>
      </span>
    </a>
  );
  if (!team.players.length) {
    return (
      <section aria-labelledby="players-title">
        <h2 id="players-title">Players</h2>
        <p className="note">Nobody yet. Add the first one below.</p>
      </section>
    );
  }
  return (
    <section aria-labelledby="players-title">
      <h2 id="players-title">
        Playing <span className="count">{`${eleven.length} of ${ELEVEN}`}</span>
      </h2>
      <p className="note">In the order they bat. A new match starts with these players.</p>
      {eleven.length > 0 && (
        <ol className="mates mates--sort mates--eleven" aria-busy={busy}>
          {eleven.map((player, i) => (
            <li key={player.id}>
              {link(player)}
              <button className="squad__move" type="button" aria-label={`Move ${player.name} up`} disabled={i === 0} onClick={() => up(i)}>
                <span aria-hidden="true" />
              </button>
              <button className="squad__out" type="button" aria-label={`Put ${player.name} on the bench`} onClick={() => void save(eleven.filter((one) => one !== player), [player, ...bench])}>
                <span aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <p className="lack" role="status">
        {problem}
      </p>
      <p className="form__error" role="alert">
        {error}
      </p>
      {bench.length > 0 && (
        <>
          <h3 className="bench">Not playing</h3>
          {eleven.length === ELEVEN && <p className="note">Eleven play already. Take somebody out first.</p>}
          <ul className="mates mates--sort" aria-busy={busy}>
            {bench.map((player) => (
              <li key={player.id}>
                {link(player)}
                <button
                  className="squad__in"
                  type="button"
                  aria-label={`${player.name} plays`}
                  disabled={eleven.length === ELEVEN}
                  onClick={() => void save([...eleven, player], bench.filter((one) => one !== player))}
                >
                  <span aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** The matches that are coming up. Until they start, others can play in them. */
function Next({ page: { team, matches }, put }: Part) {
  const { busy, error, setError, run } = useAction();
  const next = matches.filter(({ phase }) => phase === 'upcoming');
  const eleven = team.players.filter(({ playing }) => playing).map(({ id }) => id);
  useEffect(() => setError(''), [eleven.join()]); // it was about the players from before
  if (!next.length) return null;
  return (
    <section aria-labelledby="next-title">
      <h2 id="next-title">Coming up</h2>
      <p className="note">Players can change until the match starts.</p>
      <ul className="uploaded" aria-busy={busy}>
        {next.map(({ id, title, startsAt, players }) => {
          const set = players.join() === eleven.join();
          return (
            <li className="coming" key={id}>
              <span>
                {title}
                <small>{startsAt ? `Starts ${when(startsAt)}` : 'No start time yet'}</small>
              </span>
              {set ? (
                <p>Your players are set</p>
              ) : (
                <button className="btn" type="button" aria-disabled={busy} aria-label={`These players play in ${title}`} onClick={() => void run(async () => put(await setLineup(team.id, id)))}>
                  Use these players
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="form__error" role="alert">
        {error}
      </p>
    </section>
  );
}

function Details({ page: { team }, put }: Part) {
  const [[name, short], setNames] = useState([team.name, team.short]);
  const [draft, setDraft] = useState(team.details);
  const [founded, setFounded] = useState(String(team.details.founded ?? ''));
  const [saved, setSaved] = useState(false);
  const { busy, error, setError, run } = useAction();
  const set = (change: Partial<TeamDetails>) => {
    setSaved(false);
    setDraft((known) => ({ ...known, ...change }));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    if (!/^(\d{4})?$/.test(founded.trim())) return setError('Write the year with four digits, such as 2009, or leave it empty.');
    // The captain can be gone since this page was opened.
    const captain = team.players.some(({ id }) => id === draft.captain) ? draft.captain : '';
    void run(async () => {
      const next = await editTeam(team.id, name!, short!, { details: { ...draft, captain, founded: founded.trim() ? Number(founded) : null } });
      put(next);
      setNames([next.team.name, next.team.short]);
      setDraft(next.team.details);
      setSaved(true);
    });
  };
  const line = (key: 'ground' | 'city' | 'coach', label: string) => (
    <div className="field">
      <label htmlFor={`team-${key}`}>{label}</label>
      <input id={`team-${key}`} className="input" maxLength={60} value={draft[key]} onChange={({ target }) => set({ [key]: target.value })} autoComplete="off" />
    </div>
  );
  return (
    <section aria-labelledby="details-title">
      <h2 id="details-title">About the team</h2>
      <form className="setup__part" onSubmit={submit} noValidate aria-busy={busy}>
        <Names
          name={name!}
          short={short!}
          onChange={(...names) => {
            setSaved(false);
            setNames(names);
          }}
        />
        <p className="note">Another name also shows in the matches of this team, even while they are played.</p>
        <div className="field">
          <label htmlFor="team-about">In your words</label>
          <textarea id="team-about" className="input input--text" rows={5} maxLength={1000} value={draft.about} onChange={({ target }) => set({ about: target.value })} />
        </div>
        <div className="field">
          <label htmlFor="team-captain">Captain</label>
          <select id="team-captain" className="input" value={draft.captain} onChange={({ target }) => set({ captain: target.value })}>
            <option value="">Not said</option>
            {team.players.map((player) => (
              <option key={player.id} value={player.id}>
                {player.name}
              </option>
            ))}
          </select>
        </div>
        {line('coach', 'Coach')}
        {line('ground', 'Home ground')}
        {line('city', 'City')}
        <div className="field">
          <label htmlFor="team-founded">Founded in</label>
          <input
            id="team-founded"
            className="input input--short"
            inputMode="numeric"
            maxLength={4}
            placeholder="2009"
            value={founded}
            onChange={({ target }) => {
              setSaved(false);
              setFounded(target.value);
            }}
            autoComplete="off"
          />
        </div>
        <Facts facts={draft.facts} legend="Anything else, such as your colours" example={{ label: 'Colours', value: 'Blue and white' }} onChange={(facts) => set({ facts })} />
        <div>
          <p className="form__error" role="alert">
            {error}
          </p>
          <div className="row">
            <button className="btn btn--primary" type="submit" aria-disabled={busy}>
              {busy ? 'Saving' : 'Save details'}
            </button>
            <p className="saved" role="status">
              {saved && 'Saved'}
            </p>
          </div>
        </div>
      </form>
    </section>
  );
}

function NewPlayer({ page: { team }, put, say }: Part & { say: Say }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState('bat');
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const next = await addPlayer({ teamId: team.id, name, role: fromKind(kind).role, bowls: fromKind(kind).bowls ?? '' });
      put(next);
      say(`${name.trim()} ${next.team.players.find(({ id }) => id === next.id)?.playing ? 'is added, and plays' : 'is added, but not playing yet'}`);
      setName('');
      document.getElementById('new-name')?.focus();
    });
  };
  return (
    <section aria-labelledby="new-title">
      <h2 id="new-title">Add a player</h2>
      <form className="form" onSubmit={submit} noValidate aria-busy={busy}>
        <div className="field">
          <label htmlFor="new-name">Name</label>
          <input id="new-name" className="input" maxLength={30} value={name} onChange={({ target }) => setName(target.value)} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="new-kind">What they do</label>
          <Kinds id="new-kind" value={kind} onChange={setKind} />
        </div>
        <div>
          <p className="form__error" role="alert">
            {error}
          </p>
          <button className="btn btn--primary" type="submit" aria-disabled={busy}>
            {busy ? 'Adding' : 'Add player'}
          </button>
        </div>
      </form>
    </section>
  );
}

export function Kinds({ id, value, onChange }: { id: string; value: string; onChange: (kind: string) => void }) {
  return (
    <select id={id} className="input" value={value} onChange={({ target }) => onChange(target.value)}>
      {KINDS.map(([kind, label]) => (
        <option key={kind} value={kind}>
          {label}
        </option>
      ))}
    </select>
  );
}

function Remove({ page: { team }, say }: { page: Page; say: Say }) {
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useAction();
  const remove = () =>
    run(async () => {
      await deleteTeam(team.id);
      say(`${team.name} is deleted`);
      location.replace('#admin/teams');
    });
  return (
    <div>
      {asking ? (
        <Sure
          question={`Delete ${team.name} with ${plural(team.players.length, 'player')}, their pages and their past scores? This cannot be undone.`}
          yes="Delete it"
          busy={busy}
          onYes={() => void remove()}
          onNo={() => setAsking(false)}
        />
      ) : (
        <button className="btn" type="button" onClick={() => setAsking(true)}>
          Delete the team
        </button>
      )}
      <p className="form__error" role="alert">
        {error}
      </p>
    </div>
  );
}
