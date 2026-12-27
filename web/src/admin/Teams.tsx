import { useEffect, useState, type FormEvent } from 'react';
import { Face } from '../Face.tsx';
import type { Club } from '../players.ts';
import { plural } from '../scoring.ts';
import type { ApiError } from '../session.ts';
import { addPlayer, addTeam, allTeams, deleteTeam, editTeam } from './api.ts';
import { Loading, Sure, useAction } from './parts.tsx';
import { Photo } from './Photo.tsx';
import { fromKind, kindOf, KINDS } from './teams.ts';

/** Loads the teams once. A form is open on this page, so nothing changes it from outside. */
function useTeams() {
  const [teams, setTeams] = useState<Club[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = () => {
    setError(null);
    allTeams().then(setTeams, setError);
  };
  useEffect(load, []);
  return { teams, setTeams, error, load };
}

/** All teams, each with its players. */
export function Teams({ say }: { say: (text: string) => void }) {
  const { teams, error, load } = useTeams();
  const [adding, setAdding] = useState(false);
  if (!teams) return <Loading error={error} retry={load} />;
  return (
    <>
      <div className="admin__head">
        <h1>Teams</h1>
        <a className="btn" href="#admin/files">
          Upload CSV
        </a>
      </div>
      <p className="lede">Whoever is in a team here has a page of their own. Fans get there by tapping a name.</p>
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
      <div className="after">
        {adding ? (
          <NewTeam say={say} onCancel={() => setAdding(false)} />
        ) : (
          <button className="btn btn--primary" type="button" onClick={() => setAdding(true)}>
            New team
          </button>
        )}
      </div>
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

function NewTeam({ say, onCancel }: { say: (text: string) => void; onCancel: () => void }) {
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

/** One team: its names, its logo and who plays for it. */
export function TeamPage({ id, say }: { id: string; say: (text: string) => void }) {
  const { teams, setTeams, error, load } = useTeams();
  if (!teams) return <Loading error={error} retry={load} />;
  const team = teams.find((one) => one.id === id);
  if (!team) {
    return (
      <section className="notice">
        <h1>There is no such team</h1>
        <a className="btn" href="#admin/teams">
          All teams
        </a>
      </section>
    );
  }
  const change = (next: Partial<Club>) => setTeams(teams.map((one) => (one === team ? { ...one, ...next } : one)));
  return (
    <div className="setup setup--one">
      <a className="back" href="#admin/teams">
        All teams
      </a>
      <h1>{team.name}</h1>
      <Photo of="teams" id={id} name={team.name} photo={team.photo} onSaved={(photo) => change({ photo })} />
      <Rename key={team.name + team.short} team={team} put={setTeams} say={say} />
      <Players team={team} put={setTeams} />
      <NewPlayer team={team} put={setTeams} say={say} />
      <Remove team={team} say={say} />
    </div>
  );
}

interface Part {
  team: Club;
  put: (teams: Club[]) => void;
}

function Rename({ team, put, say }: Part & { say: (text: string) => void }) {
  const [[name, short], setNames] = useState([team.name, team.short]);
  const { busy, error, run } = useAction();
  const changed = name !== team.name || short !== team.short;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!changed) return;
    void run(async () => {
      put(await editTeam(team.id, name!, short!));
      say('The new name is saved');
    });
  };
  return (
    <form className="setup__part" onSubmit={submit} noValidate aria-busy={busy}>
      <Names name={name!} short={short!} onChange={(...names) => setNames(names)} />
      <p className="note">Another name also shows in the matches of this team, even while they are played.</p>
      <p className="form__error" role="alert">
        {error}
      </p>
      <div className="row">
        <button className="btn" type="submit" aria-disabled={busy || !changed}>
          Save the name
        </button>
      </div>
    </form>
  );
}

function Players({ team, put }: Part) {
  const { busy, error, run } = useAction();
  const { players } = team;
  const up = (i: number) => {
    const order = players.map(({ id }) => id);
    [order[i - 1], order[i]] = [order[i]!, order[i - 1]!];
    void run(async () => put(await editTeam(team.id, team.name, team.short, order)));
  };
  return (
    <section aria-labelledby="players-title">
      <h2 id="players-title">Players</h2>
      {players.length === 0 ? (
        <p className="note">Nobody yet. Add them one by one below, or all at once with a CSV file.</p>
      ) : (
        <>
          <p className="note">In the order they bat. A new match starts with the first eleven.</p>
          <ol className="mates mates--sort" aria-busy={busy}>
            {players.map((player, i) => (
              <li key={player.id}>
                <a href={`#admin/player/${player.id}`}>
                  <Face name={player.name} photo={player.photo} />
                  <span>
                    {player.name}
                    <small>{KINDS.find(([kind]) => kind === kindOf(player))?.[1]}</small>
                  </span>
                </a>
                <button className="squad__move" type="button" aria-label={`Move ${player.name} up`} disabled={i === 0} onClick={() => up(i)}>
                  <span aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
      <p className="form__error" role="alert">
        {error}
      </p>
    </section>
  );
}

function NewPlayer({ team, put, say }: Part & { say: (text: string) => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState('bat');
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const { teams } = await addPlayer({ teamId: team.id, name, role: fromKind(kind).role, bowls: fromKind(kind).bowls ?? '' });
      put(teams);
      say(`${name.trim()} is added`);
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

function Remove({ team, say }: { team: Club; say: (text: string) => void }) {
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
