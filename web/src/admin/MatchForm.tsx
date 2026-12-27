import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Club } from '../players.ts';
import type { ApiError } from '../session.ts';
import type { Player } from '../types.ts';
import { addMatch, allTeams, editMatch, oneMatch, setPhase, type Details, type Pitch, type Scoring, type Settings } from './api.ts';
import { Choice, Loading, useAction } from './parts.tsx';
import { BLANK, fromKind, homeOf, kindOf, KINDS, renamed, sideOf, type Squad } from './teams.ts';

/** What the form holds: as it is typed, and only made into settings when it is saved. */
interface Draft {
  title: string;
  venue: string;
  overs: string;
  teams: [Squad, Squad];
  scoring: Scoring;
  repeats: boolean;
  /** In seconds. Empty is the usual speed. */
  seconds: string;
  pitch: Pitch;
  favourite: '' | '0' | '1';
  start: 'self' | 'time';
  /** As the browser's date field writes it, in the time of this phone. */
  startsAt: string;
  note: string;
  shown: boolean;
}

const two = (n: number) => String(n).padStart(2, '0');
/** The browser's date field knows nothing about time zones. */
const forField = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
const nextHour = () => {
  const at = new Date(Date.now() + 60 * 60_000);
  at.setMinutes(0, 0, 0);
  return forField(at);
};

const fresh = (clubs: Club[]): Draft => ({
  title: '', venue: 'Sahyadri Stadium', overs: '10', teams: [0, 1].map((i) => (clubs[i] ? sideOf(clubs[i]) : BLANK)) as [Squad, Squad], scoring: 'manual', repeats: false,
  seconds: '', pitch: '', favourite: '', start: 'self', startsAt: '', note: '', shown: true,
});

const draftOf = ({ settings: s, match }: Details, copy: boolean): Draft => ({
  title: s.title, venue: s.venue, overs: String(s.overs), teams: match.teams, scoring: s.scoring, repeats: s.repeats && !(copy && s.demo),
  seconds: s.intervalMs ? String(s.intervalMs / 1000) : '', pitch: s.pitch,
  favourite: s.favourite ? (s.favourite === match.teams[0].id ? '0' : '1') : '',
  start: s.startsAt && !copy ? 'time' : 'self', startsAt: s.startsAt && !copy ? forField(new Date(s.startsAt)) : '',
  note: copy ? '' : s.note, shown: copy || s.shown,
});

/** `was` is the match that is being changed, if there is one. */
export function settingsOf(draft: Draft, was: Details | null): Partial<Settings> {
  const started = was !== null && (was.recent.length > 0 || was.state.loop > 1);
  const teams = draft.teams.map(({ name, short, players }, i) => {
    const before = was?.match.teams[i];
    const code = short.trim().toUpperCase();
    // Fans chose their team by its id, so it only changes when this becomes another team.
    return { id: before && (started || before.short === code) ? before.id : code.toLowerCase(), name, short: code, players };
  });
  return {
    title: draft.title.trim() || defaultTitle(draft.teams),
    venue: draft.venue,
    overs: Number(draft.overs),
    teams,
    scoring: draft.scoring,
    repeats: draft.repeats,
    intervalMs: Math.round(Number(draft.seconds) * 1000),
    pitch: draft.pitch,
    favourite: draft.favourite && teams[Number(draft.favourite)]!.id,
    note: draft.note,
    ...(was?.settings.phase === 'upcoming' || !was ? { startsAt: draft.start === 'time' ? new Date(draft.startsAt).toISOString() : '' } : {}),
    ...(was ? { version: was.settings.version } : { shown: draft.shown }),
  };
}

const defaultTitle = ([one, two]: [Squad, Squad]) => (one.name && two.name ? `${one.name} vs ${two.name}` : '');

interface Props {
  /** The id of the match to change, or to start from. */
  edit?: string;
  copyOf?: string;
  say: (text: string) => void;
}

export function MatchForm({ edit, copyOf, say }: Props) {
  const from = edit || copyOf;
  const [loaded, setLoaded] = useState<{ clubs: Club[]; details: Details | null } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let gone = false;
    setError(null);
    Promise.all([allTeams(), from ? oneMatch(from) : null]).then(
      ([clubs, details]) => gone || setLoaded({ clubs, details }),
      (err: ApiError) => gone || setError(err),
    );
    return () => void (gone = true);
  }, [from, turn]);
  const again = () => {
    setLoaded(null);
    setTurn(turn + 1);
  };
  if (!loaded) return <Loading error={error} retry={again} />;
  const { clubs, details } = loaded;
  return <Form key={turn} clubs={clubs} was={edit ? details : null} first={details ? draftOf(details, !edit) : fresh(clubs)} again={again} say={say} />;
}

function Form({ clubs, was, first, again, say }: { clubs: Club[]; was: Details | null; first: Draft; again: () => void; say: (text: string) => void }) {
  const [draft, setDraft] = useState(first);
  const { busy, error, setError, run } = useAction();
  const [stale, setStale] = useState(false);
  const set = (change: Partial<Draft>) => setDraft((known) => ({ ...known, ...change }));
  const demo = was?.settings.demo ?? false;
  const started = was !== null && (was.recent.length > 0 || was.state.loop > 1);
  const waiting = !was || was.settings.phase === 'upcoming';
  const [startNow, setStartNow] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (waiting && draft.start === 'time') {
      if (!draft.startsAt) return setError('Choose the day and time of the start.');
      if (new Date(draft.startsAt) < new Date()) return setError('That start time has passed already.');
    }
    void run(async () => {
      try {
        const settings = settingsOf(draft, was);
        let { settings: saved } = was ? await editMatch(was.settings.id, settings) : await addMatch(settings);
        // If this does not work, the match is there all the same, with a button to start it.
        if (!was && startNow && draft.start === 'self' && draft.shown) saved = await setPhase(saved.id, 'live').then(({ settings }) => settings, () => saved);
        say(was ? 'The changes are saved' : saved.phase === 'live' ? `${saved.title} has started` : `${saved.title} is added`);
        location.replace(`#admin/match/${saved.id}`);
      } catch (err) {
        setStale((err as ApiError).status === 409 && was !== null);
        throw err;
      }
    });
  };

  return (
    <form className="setup" onSubmit={submit} noValidate aria-busy={busy}>
      <a className="back" href={was ? `#admin/match/${was.settings.id}` : '#admin'}>
        {was ? 'Back to the match' : 'All matches'}
      </a>
      <h1>{was ? 'Change settings' : 'New match'}</h1>
      {started && <p className="lede">The match has started. What has been played stays, so players who have batted or bowled keep their names.</p>}

      <div className="setup__teams">
        {([0, 1] as const).map((i) => (
          <TeamFields
            key={i}
            title={i === 0 ? 'Bats first' : 'Bats second'}
            clubs={clubs}
            team={draft.teams[i]}
            id={`team${i}`}
            started={started}
            onChange={(team) => set({ teams: i === 0 ? [team, draft.teams[1]] : [draft.teams[0], team] })}
          />
        ))}
      </div>
      {!started && (
        <button
          className="btn"
          type="button"
          onClick={() => set({ teams: [draft.teams[1], draft.teams[0]], favourite: draft.favourite && (draft.favourite === '0' ? '1' : '0') })}
        >
          Swap the teams
        </button>
      )}

      <section className="setup__part" aria-labelledby="part-match">
        <h2 id="part-match">The match</h2>
        <div className="field">
          <label htmlFor="title">Name</label>
          <input id="title" className="input" maxLength={80} value={draft.title} placeholder={defaultTitle(draft.teams)} onChange={({ target }) => set({ title: target.value })} autoComplete="off" />
          <small>Empty: both teams with “vs” between them.</small>
        </div>
        <div className="field">
          <label htmlFor="venue">Venue</label>
          <input id="venue" className="input" maxLength={60} value={draft.venue} onChange={({ target }) => set({ venue: target.value })} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="overs">Overs a side</label>
          <input id="overs" className="input input--short" type="number" inputMode="numeric" min={1} max={50} value={draft.overs} onChange={({ target }) => set({ overs: target.value })} />
          <small>1 to 50.</small>
        </div>
        <div className="field">
          <label htmlFor="note">Message to fans</label>
          <input id="note" className="input" maxLength={140} value={draft.note} onChange={({ target }) => set({ note: target.value })} autoComplete="off" />
          <small>Optional. It shows above the score, until the match starts, stops or ends.</small>
        </div>
      </section>

      {!demo && (
        <section className="setup__part" aria-labelledby="part-play">
          <h2 id="part-play">Who bowls?</h2>
          <Choice
            name="scoring"
            label="Scoring"
            value={draft.scoring}
            options={[['manual', 'By hand'], ['auto', 'By itself']]}
            onChange={(scoring) => set({ scoring })}
            hint={draft.scoring === 'manual' ? 'You tap every ball, for a match that is really played.' : 'The computer plays the match, ball by ball.'}
          />
        </section>
      )}

      {draft.scoring === 'auto' && (
        <section className="setup__part" aria-labelledby="part-auto">
          <h2 id="part-auto">How it plays</h2>
          <div className="field">
            <label htmlFor="seconds">Seconds between two balls</label>
            <input
              id="seconds"
              className="input input--short"
              type="number"
              inputMode="decimal"
              min={1}
              max={demo ? 2.8 : 60}
              step={0.1}
              value={draft.seconds}
              placeholder="2.5"
              onChange={({ target }) => set({ seconds: target.value })}
            />
            <small>{demo ? '1 to 2.8: the demo promises a ball every 3 seconds.' : '1 to 60. Empty is the usual speed.'}</small>
          </div>
          <Choice name="pitch" label="The pitch helps" value={draft.pitch} options={[['', 'Nobody'], ['batting', 'Batters'], ['bowling', 'Bowlers']]} onChange={(pitch) => set({ pitch })} />
          <Choice
            name="favourite"
            label="The stronger team"
            value={draft.favourite}
            options={[['', 'Even'], ['0', draft.teams[0].short || 'First'], ['1', draft.teams[1].short || 'Second']]}
            onChange={(favourite) => set({ favourite })}
            hint="A stronger team wins more often, but not always."
          />
          {!demo && (
            <label className="check">
              <input type="checkbox" checked={draft.repeats} onChange={({ target }) => set({ repeats: target.checked })} />
              Start again when it ends
            </label>
          )}
        </section>
      )}

      {waiting && (
        <section className="setup__part" aria-labelledby="part-start">
          <h2 id="part-start">The start</h2>
          <Choice
            name="start"
            label="When"
            value={draft.start}
            options={[['self', 'I start it'], ['time', 'At a set time']]}
            onChange={(start) => set({ start, startsAt: draft.startsAt || nextHour() })}
            hint={draft.start === 'time' ? 'It starts by itself, also when nobody has the portal open.' : undefined}
          />
          {draft.start === 'time' && (
            <div className="field">
              <label htmlFor="starts">Day and time</label>
              <input id="starts" className="input" type="datetime-local" value={draft.startsAt} onChange={({ target }) => set({ startsAt: target.value })} />
            </div>
          )}
          {!was && (
            <div>
              <label className="check">
                <input type="checkbox" checked={draft.shown} onChange={({ target }) => set({ shown: target.checked })} />
                Show it to fans
              </label>
              {draft.start === 'self' && draft.shown && (
                <label className="check">
                  <input type="checkbox" checked={startNow} onChange={({ target }) => setStartNow(target.checked)} />
                  Start it right away
                </label>
              )}
            </div>
          )}
        </section>
      )}

      <div className="setup__end">
        <p className="form__error" role="alert">
          {error}
        </p>
        <div className="row">
          <button className="btn btn--primary" type="submit" aria-disabled={busy}>
            {busy ? 'Saving' : was ? 'Save changes' : 'Add the match'}
          </button>
          {stale && (
            <button className="btn" type="button" onClick={again}>
              Load it again
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

interface TeamProps {
  id: string;
  title: string;
  /** All teams there are. */
  clubs: Club[];
  team: Squad;
  started: boolean;
  onChange: (team: Squad) => void;
}

function TeamFields({ id, title, clubs, team, started, onChange }: TeamProps) {
  const { name, short, players } = team;
  const home = homeOf(team, clubs);
  const bench = home?.players.filter((mate) => !players.some((player) => player.id === mate.id)) ?? [];
  const list = useRef<HTMLOListElement>(null);
  const put = (next: Player[]) => onChange({ ...team, players: next });
  const swap = (i: number, j: number) => put(players.map((player, at) => (at === i ? players[j]! : at === j ? players[i]! : player)));
  return (
    <section className="setup__part" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {!started && (
        <div className="field">
          <label htmlFor={`${id}-from`}>Team</label>
          <select id={`${id}-from`} className="input" value={home?.id ?? ''} onChange={({ target }) => onChange(clubs[target.selectedIndex] ? sideOf(clubs[target.selectedIndex]!) : BLANK)}>
            {clubs.map((club) => (
              <option key={club.id} value={club.id}>
                {club.name}
              </option>
            ))}
            <option value="">A new team</option>
          </select>
        </div>
      )}
      <div className="setup__names">
        <div className="field">
          <label htmlFor={`${id}-name`}>Team name</label>
          <input id={`${id}-name`} className="input" maxLength={40} value={name} onChange={({ target }) => onChange({ ...team, name: target.value })} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor={`${id}-short`}>Short</label>
          <input id={`${id}-short`} className="input" maxLength={4} value={short} autoCapitalize="characters" onChange={({ target }) => onChange({ ...team, short: target.value.toUpperCase() })} autoComplete="off" />
        </div>
      </div>
      <details className="card" open={players.some((player) => !player.name)}>
        <summary>
          Players
          <span className="card__score">{players.length}</span>
        </summary>
        <p className="note">In the order they bat, as the team has set it. 5 to 11 players, one of them the wicket-keeper, and at least two who bowl. A new name gets a page of its own.</p>
        <datalist id={`${id}-bench`}>
          {bench.map((mate) => (
            <option key={mate.id} value={mate.name} />
          ))}
        </datalist>
        <ol className="squad" ref={list}>
          {players.map((player, i) => (
            <li key={i}>
              <input
                className="input"
                aria-label={`Player ${i + 1}`}
                placeholder={`Player ${i + 1}`}
                maxLength={30}
                value={player.name}
                list={bench.length ? `${id}-bench` : undefined}
                onChange={({ target }) => put(players.map((one, at) => (at === i ? renamed(one, target.value, home) : one)))}
                autoComplete="off"
              />
              <select
                className="input"
                aria-label={`What ${player.name || `player ${i + 1}`} does`}
                value={kindOf(player)}
                onChange={({ target }) => {
                  const { role, bowls } = fromKind(target.value);
                  put(players.map((one, at) => (at === i ? { ...(one.id && { id: one.id }), name: one.name, role, ...(bowls && { bowls }) } : one)));
                }}
              >
                {KINDS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <button className="squad__move" type="button" aria-label={`Move ${player.name || `player ${i + 1}`} up`} disabled={i === 0} onClick={() => swap(i, i - 1)}>
                <span aria-hidden="true" />
              </button>
              <button
                className="squad__out"
                type="button"
                aria-label={`Leave out ${player.name || `player ${i + 1}`}`}
                disabled={players.length <= 5}
                onClick={() => put(players.filter((_, at) => at !== i))}
              >
                <span aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
        {players.length < 11 && (
          <button
            className="btn"
            type="button"
            onClick={() => {
              put([...players, { name: '', role: 'bat' }]);
              requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>('li:last-child input')?.focus());
            }}
          >
            Add a player
          </button>
        )}
      </details>
    </section>
  );
}
