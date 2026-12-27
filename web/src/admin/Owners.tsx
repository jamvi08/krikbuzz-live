import { useEffect, useState, type FormEvent } from 'react';
import type { ApiError } from '../session.ts';
import { addOwner, ownersOf, removeOwner, type Hired, type Owner } from './api.ts';
import { Loading, Sure, useAction } from './parts.tsx';

/** Who looks after a team. Only the admin sees and changes this. */
export function Owners({ team, name }: { team: string; name: string }) {
  const [owners, setOwners] = useState<Owner[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = () => {
    setError(null);
    ownersOf(team).then(setOwners, setError);
  };
  useEffect(load, [team]);
  return (
    <section aria-labelledby="owners-title">
      <h2 id="owners-title">Owners</h2>
      <p className="note">An owner changes this page and its players, and says who of them plays. They cannot touch other teams, nor the score.</p>
      {owners ? (
        <>
          {owners.length > 0 && (
            <ul className="people">
              {owners.map((owner) => (
                <One key={owner.id} owner={owner} team={team} name={name} put={setOwners} />
              ))}
            </ul>
          )}
          <Add team={team} name={name} put={setOwners} />
        </>
      ) : (
        <Loading error={error} retry={load} />
      )}
    </section>
  );
}

function One({ owner: { id, name: who, email }, team, name, put }: { owner: Owner; team: string; name: string; put: (owners: Owner[]) => void }) {
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState(false);
  return (
    <li>
      <div className="person">
        <h3>{who}</h3>
        <p>{email}</p>
      </div>
      {asking ? (
        <Sure question={`${who} can no longer change ${name}. Their account stays. Go on?`} yes="Remove" busy={busy} onYes={() => void run(async () => put(await removeOwner(team, id)))} onNo={() => setAsking(false)} />
      ) : (
        <button className="btn" type="button" aria-label={`Remove ${who}`} onClick={() => setAsking(true)}>
          Remove
        </button>
      )}
      <p className="form__error" role="alert">
        {error}
      </p>
    </li>
  );
}

function Add({ team, name, put }: { team: string; name: string; put: (owners: Owner[]) => void }) {
  const [email, setEmail] = useState('');
  const [who, setWho] = useState('');
  const [added, setAdded] = useState<(Hired & { email: string }) | null>(null);
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setAdded(null);
    void run(async () => {
      const hired = await addOwner(team, email, who);
      put(hired.owners);
      setAdded({ ...hired, email: email.trim() });
      setEmail('');
      setWho('');
    });
  };
  return (
    <div className="after">
      <form className="form" onSubmit={submit} noValidate aria-busy={busy}>
        <div className="field">
          <label htmlFor="owner-email">Email address of the owner</label>
          <input id="owner-email" className="input" type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={email} onChange={({ target }) => setEmail(target.value)} />
        </div>
        <div className="field">
          <label htmlFor="owner-name">Their name</label>
          <input id="owner-name" className="input" maxLength={40} autoComplete="off" value={who} onChange={({ target }) => setWho(target.value)} />
          <small>Only needed if they have no account yet. Then we create one.</small>
        </div>
        <div>
          <p className="form__error" role="alert">
            {error}
          </p>
          <button className="btn btn--primary" type="submit" aria-disabled={busy}>
            {busy ? 'Adding' : 'Add owner'}
          </button>
        </div>
      </form>
      <div role="status">{added && <Added {...added} team={name} />}</div>
    </div>
  );
}

function Added({ email, password, emailed, team }: { email: string; password?: string; emailed: boolean; team: string }) {
  if (!password) {
    return (
      <p className="note">
        {email} looks after {team} now. {emailed ? 'We have sent them an email.' : 'The team is on their account page, after they open the app again.'}
      </p>
    );
  }
  return (
    <div className="sure">
      {emailed ? (
        <p>We created an account for {email} and sent them an email. With that they choose a password of their own. If it does not arrive, give them this one. It is shown only now:</p>
      ) : (
        <p>We created an account for {email}. Give them this password. It is shown only now:</p>
      )}
      <p className="secret">{password}</p>
      <p>Their team is on their account page.</p>
    </div>
  );
}
