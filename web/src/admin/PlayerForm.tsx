import { useEffect, useState, type FormEvent } from 'react';
import { ageOf, batting, bowling, dayOf, profileOf, type Club, type Fact, type Person, type Score } from '../players.ts';
import type { ApiError } from '../session.ts';
import { allTeams, deletePlayer, deleteScore, editPlayer, uploadedScores } from './api.ts';
import { Choice, Loading, Sure, useAction } from './parts.tsx';
import { Photo } from './Photo.tsx';
import { fromKind, kindOf } from './teams.ts';
import { Kinds } from './Teams.tsx';

interface Loaded {
  player: Person;
  clubs: Club[];
  scores: Score[];
}

/** Everything about one player that the admin can change. */
export function PlayerPage({ id, say }: { id: string; say: (text: string) => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = () => {
    setError(null);
    Promise.all([profileOf(id), allTeams(), uploadedScores(id)]).then(([{ player }, clubs, scores]) => setLoaded({ player, clubs, scores }), setError);
  };
  useEffect(load, [id]);
  if (!loaded) return <Loading error={error} retry={load} />;
  const { player, clubs, scores } = loaded;
  const club = clubs.find((one) => one.id === player.teamId);
  return (
    <div className="setup setup--one">
      <a className="back" href={`#admin/team/${player.teamId}`}>
        {club?.name ?? 'The team'}
      </a>
      <div>
        <h1>{player.name}</h1>
        <a className="back" href={`#player/${id}`}>
          See the page as a fan
        </a>
      </div>
      <Photo of="players" id={id} name={player.name} photo={player.photo} onSaved={(photo) => setLoaded({ ...loaded, player: { ...player, photo } })} />
      <Form player={player} clubs={clubs} onSaved={(next) => setLoaded({ ...loaded, player: next })} />
      {scores.length > 0 && <Uploaded id={id} scores={scores} put={(next) => setLoaded({ ...loaded, scores: next })} />}
      <Remove player={player} say={say} />
    </div>
  );
}

/** One more line than there is something in, to write in. */
const withRoom = (facts: Fact[]) => (facts.length < 12 && facts.every(({ label, value }) => label || value) ? [...facts, { label: '', value: '' }] : facts);

function Form({ player, clubs, onSaved }: { player: Person; clubs: Club[]; onSaved: (player: Person) => void }) {
  const [draft, setDraft] = useState(player);
  const [shirt, setShirt] = useState(player.shirt === null ? '' : String(player.shirt));
  const [saved, setSaved] = useState(false);
  const { busy, error, setError, run } = useAction();
  const set = (change: Partial<Person>) => {
    setSaved(false);
    setDraft((known) => ({ ...known, ...change }));
  };
  const facts = withRoom(draft.facts);
  const setFact = (i: number, change: Partial<Fact>) => set({ facts: facts.map((fact, at) => (at === i ? { ...fact, ...change } : fact)) });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    if (!/^\d{0,3}$/.test(shirt.trim())) return setError('The shirt number goes from 0 to 999, or stays empty.');
    void run(async () => {
      const { player: next } = await editPlayer({ ...draft, shirt: shirt.trim() === '' ? null : Number(shirt) });
      setDraft(next);
      setShirt(next.shirt === null ? '' : String(next.shirt));
      onSaved(next);
      setSaved(true);
    });
  };

  return (
    <form className="setup" onSubmit={submit} noValidate aria-busy={busy}>
      <section className="setup__part" aria-labelledby="part-who">
        <h2 id="part-who">Who they are</h2>
        <div className="field">
          <label htmlFor="player-name">Name</label>
          <input id="player-name" className="input" maxLength={30} value={draft.name} onChange={({ target }) => set({ name: target.value })} autoComplete="off" />
          <small>Another name also shows in their matches, even while they are played.</small>
        </div>
        <div className="field">
          <label htmlFor="player-team">Team</label>
          <select id="player-team" className="input" value={draft.teamId} onChange={({ target }) => set({ teamId: target.value })}>
            {clubs.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="player-shirt">Shirt number</label>
          <input id="player-shirt" className="input input--short" type="number" inputMode="numeric" min={0} max={999} value={shirt} onChange={({ target }) => {
            setSaved(false);
            setShirt(target.value);
          }} />
        </div>
        <div className="field">
          <label htmlFor="player-born">Born</label>
          <input id="player-born" className="input input--short" type="date" value={draft.born} onChange={({ target }) => set({ born: target.value })} />
          {draft.born && <small>{ageOf(draft.born)} years old</small>}
        </div>
        <div className="field">
          <label htmlFor="player-home">From</label>
          <input id="player-home" className="input" maxLength={60} value={draft.home} onChange={({ target }) => set({ home: target.value })} autoComplete="off" />
        </div>
      </section>

      <section className="setup__part" aria-labelledby="part-plays">
        <h2 id="part-plays">How they play</h2>
        <div className="field">
          <label htmlFor="player-kind">What they do</label>
          <Kinds
            id="player-kind"
            value={kindOf(draft)}
            onChange={(kind) => {
              const { role, bowls = '' } = fromKind(kind);
              set({ role, bowls });
            }}
          />
          <small>For the next match you set up. In a match that is set up already, change it there.</small>
        </div>
        <Choice name="bats" label="Bats" value={draft.bats} options={[['right', 'Right'], ['left', 'Left'], ['', 'Not said']]} onChange={(bats) => set({ bats })} />
        <div className="field">
          <label htmlFor="player-style">Bowling style</label>
          <input id="player-style" className="input" maxLength={40} value={draft.style} placeholder="Right-arm fast" onChange={({ target }) => set({ style: target.value })} autoComplete="off" />
        </div>
      </section>

      <section className="setup__part" aria-labelledby="part-more">
        <h2 id="part-more">More about them</h2>
        <div className="field">
          <label htmlFor="player-about">In your words</label>
          <textarea id="player-about" className="input input--text" rows={5} maxLength={600} value={draft.about} onChange={({ target }) => set({ about: target.value })} />
        </div>
        <fieldset className="more">
          <legend>Anything else, such as a nickname</legend>
          {facts.map(({ label, value }, i) => (
            <div className="more__line" key={i}>
              <input className="input" aria-label={`Detail ${i + 1}: what it is`} placeholder="Nickname" maxLength={30} value={label} onChange={({ target }) => setFact(i, { label: target.value })} autoComplete="off" />
              <input className="input" aria-label={`Detail ${i + 1}: ${label || 'the answer'}`} placeholder="Rocket" maxLength={80} value={value} onChange={({ target }) => setFact(i, { value: target.value })} autoComplete="off" />
              <button className="squad__out" type="button" aria-label={`Leave out ${label || `detail ${i + 1}`}`} disabled={!label && !value} onClick={() => set({ facts: facts.filter((_, at) => at !== i) })}>
                <span aria-hidden="true" />
              </button>
            </div>
          ))}
        </fieldset>
      </section>

      <div className="setup__end">
        <p className="form__error" role="alert">
          {error}
        </p>
        <div className="row">
          <button className="btn btn--primary" type="submit" aria-disabled={busy}>
            {busy ? 'Saving' : 'Save player'}
          </button>
          <p className="saved" role="status">
            {saved && 'Saved'}
          </p>
        </div>
      </div>
    </form>
  );
}

/** The scores that came from files. Those of our own matches come from the balls, so nobody can change them here. */
function Uploaded({ id, scores, put }: { id: string; scores: Score[]; put: (scores: Score[]) => void }) {
  const { busy, error, run } = useAction();
  return (
    <section aria-labelledby="uploaded-title">
      <h2 id="uploaded-title">Uploaded scores</h2>
      <p className="note">To correct one, upload it again with the same date and match.</p>
      <ul className="uploaded" aria-busy={busy}>
        {scores.map((score) => (
          <li key={score.id}>
            <span>
              {score.title}
              <small>{[dayOf(score.at), score.runs !== null && batting(score), score.bowled !== null && bowling(score)].filter(Boolean).join(', ')}</small>
            </span>
            <button className="squad__out" type="button" aria-label={`Remove ${score.title}, ${dayOf(score.at)}`} onClick={() => void run(async () => put(await deleteScore(id, score.id)))}>
              <span aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <p className="form__error" role="alert">
        {error}
      </p>
    </section>
  );
}

function Remove({ player: { id, name, teamId }, say }: { player: Person; say: (text: string) => void }) {
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useAction();
  const remove = () =>
    run(async () => {
      await deletePlayer(id);
      say(`${name} is deleted`);
      location.replace(`#admin/team/${teamId}`);
    });
  return (
    <div>
      {asking ? (
        <Sure question={`Delete ${name}, their page and their past scores? This cannot be undone.`} yes="Delete" busy={busy} onYes={() => void remove()} onNo={() => setAsking(false)} />
      ) : (
        <button className="btn" type="button" onClick={() => setAsking(true)}>
          Delete the player
        </button>
      )}
      <p className="form__error" role="alert">
        {error}
      </p>
    </div>
  );
}
