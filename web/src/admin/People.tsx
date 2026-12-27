import { useState, type FormEvent } from 'react';
import { addModerator, allMatches, allModerators, giveMatches, removeModerator, type Managed, type Moderator } from './api.ts';
import { Loading, Sure, useAction, usePolled } from './parts.tsx';

/** Who may help the admin, and with which matches. */
export function People() {
  const matches = usePolled(allMatches, 30_000);
  const people = usePolled(allModerators, 15_000);
  const { data: list } = people;
  if (!matches.data || !list) {
    const failed = matches.data ? people : matches;
    return <Loading error={failed.error} retry={failed.reload} />;
  }
  return (
    <>
      <h1>Moderators</h1>
      <p className="lede">A moderator can change, start, pause and score the matches you tick, and nothing else.</p>
      {list.length === 0 && <p className="note">Nobody yet. Add the first one below.</p>}
      <ul className="people">
        {list.map((person) => (
          <Person key={person.id} person={person} matches={matches.data!} put={people.put} />
        ))}
      </ul>
      <Add matches={matches.data} put={people.put} />
    </>
  );
}

function Ticks({ legend, matches, ticked, busy, onChange }: { legend: string; matches: Managed[]; ticked: string[]; busy: boolean; onChange: (ids: string[]) => void }) {
  return (
    <fieldset className="ticks" aria-busy={busy}>
      <legend>{legend}</legend>
      {matches.map(({ id, title, demo }) => (
        <label className="check" key={id}>
          <input type="checkbox" checked={ticked.includes(id)} onChange={({ target }) => onChange(target.checked ? [...ticked, id] : ticked.filter((one) => one !== id))} />
          {demo ? 'Demo match' : title}
        </label>
      ))}
    </fieldset>
  );
}

function Person({ person: { id, name, email, matches: own }, matches, put }: { person: Moderator; matches: Managed[]; put: (list: Moderator[]) => void }) {
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState(false);
  return (
    <li>
      <div className="person">
        <h2>{name}</h2>
        <p>{email}</p>
      </div>
      <Ticks legend={`Matches of ${name}`} matches={matches} ticked={own} busy={busy} onChange={(ids) => void run(async () => put(await giveMatches(id, ids)))} />
      {asking ? (
        <Sure question={`${name} stays a fan, but can no longer change any match. Go on?`} yes="Remove" busy={busy} onYes={() => void run(async () => put(await removeModerator(id)))} onNo={() => setAsking(false)} />
      ) : (
        <button className="btn" type="button" aria-label={`Remove ${name}`} onClick={() => setAsking(true)}>
          Remove
        </button>
      )}
      <p className="form__error" role="alert">
        {error}
      </p>
    </li>
  );
}

function Add({ matches, put }: { matches: Managed[]; put: (list: Moderator[]) => void }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [ticked, setTicked] = useState<string[]>([]);
  const [added, setAdded] = useState<{ email: string; password?: string } | null>(null);
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setAdded(null);
    void run(async () => {
      const { moderators, password } = await addModerator(email, name, ticked);
      put(moderators);
      setAdded({ email: email.trim(), password });
      setEmail('');
      setName('');
      setTicked([]);
    });
  };
  return (
    <section className="block" aria-labelledby="add-title">
      <h2 id="add-title">Add a moderator</h2>
      <form className="form" onSubmit={submit} noValidate aria-busy={busy}>
        <div className="field">
          <label htmlFor="mod-email">Their email address</label>
          <input id="mod-email" className="input" type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={email} onChange={({ target }) => setEmail(target.value)} />
        </div>
        <div className="field">
          <label htmlFor="mod-name">Their name</label>
          <input id="mod-name" className="input" maxLength={40} autoComplete="off" value={name} onChange={({ target }) => setName(target.value)} />
          <small>Only needed if they have no account yet. Then we create one.</small>
        </div>
        <Ticks legend="Matches they may change" matches={matches} ticked={ticked} busy={busy} onChange={setTicked} />
        <div>
          <p className="form__error" role="alert">
            {error}
          </p>
          <button className="btn btn--primary" type="submit" aria-disabled={busy}>
            {busy ? 'Adding' : 'Add moderator'}
          </button>
        </div>
      </form>
      <div role="status">
        {added &&
          (added.password ? (
            <div className="sure">
              <p>
                We created an account for {added.email}. Give them this password. It is shown only now:
              </p>
              <p className="secret">{added.password}</p>
              <p>They sign in with it, and find their matches on the account page.</p>
            </div>
          ) : (
            <p className="note">{added.email} is a moderator now. Their matches are on their account page, after they open the app again.</p>
          ))}
      </div>
    </section>
  );
}
