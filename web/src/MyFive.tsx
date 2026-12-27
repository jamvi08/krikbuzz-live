import { useEffect, useRef, useState } from 'react';
import {
  begun, doing, earnedBy, fiveStart, number, PER_TEAM, place, playerOf, sideOf, signed, SIZE, sorted, standing, surprise, timesOf,
  type Five, type Fives, type Form, type MyFive,
} from './fives.ts';
import { ContactLink } from './Contact.tsx';
import { Face, Who } from './Face.tsx';
import type { LiveView } from './live.ts';
import { matchLink } from './matches.ts';
import { ROLES, usePhotos } from './players.ts';
import { overName, whenItStarts } from './predictions.ts';
import { currentInnings, plural, POINTS, surname } from './scoring.ts';
import type { ApiError, User } from './session.ts';
import type { FiveTable, MatchInfo, MatchState, MatchStatus, OverId, Player } from './types.ts';

interface Props {
  view: LiveView;
  user: User | null;
  fives: Fives;
}

/** The game with five players: picking them, watching them score, and how it went. */
export function MyFive({ view, user, fives }: Props) {
  const match = view.match!;
  const state = view.state!;
  const { now, next, done } = sorted(fives.mine, state, view.play);
  const start = fiveStart(match, state, view.play);
  const [picking, setPicking] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const shown = now ?? next ?? (done && state.loop - done.loop <= 1 ? done : undefined);
  // The match they picked for has begun or ended meanwhile: show them that, not the list of players.
  useEffect(() => setPicking(false), [now?.loop, next?.loop]);

  const save = async (five: Five) => {
    await fives.save(five);
    setPicking(false);
    window.scrollTo(0, 0);
    top.current?.focus({ preventScroll: true });
  };
  const open = start && !next && (!now || start.loop > state.loop); // they can pick one now

  return (
    <div className="predict">
      <div ref={top} tabIndex={-1}>
        {user && !fives.mine ? (
          fives.failed ? (
            <section className="notice" role="alert">
              <h1>We could not load your five</h1>
              <button className="btn" type="button" onClick={fives.reload}>
                Try again
              </button>
            </section>
          ) : (
            <div role="status">
              <p className="visually-hidden">Loading your five</p>
              <div className="skel skel--row" />
              <div className="skel skel--row" />
            </div>
          )
        ) : open && (picking || !shown) ? (
          <Picker match={match} state={state} start={start} form={fives.form} user={user} onSave={save} onBack={shown && (() => setPicking(false))} />
        ) : shown ? (
          <>
            <Tally state={state} five={shown} phase={shown === now ? 'now' : shown === next ? 'next' : 'done'} table={view.fives} userId={user?.id} />
            {shown === done && <Share match={match} five={done} />}
            {open && <Again five={shown} over={shown === done} onAgain={save} onNew={() => setPicking(true)} />}
            <Squad match={match} state={state} five={shown} gains={shown === now ? fives.gains : []} />
          </>
        ) : (
          <>
            <h1>My Five</h1>
            <p className="picked">This match has no over left for a new five.</p>
          </>
        )}
      </div>
      <div>
        <Table table={view.fives} state={state} play={view.play} me={now && begun(now, state) ? now : done?.loop === state.loop ? done : now} user={user} />
        <Rules />
      </div>
    </div>
  );
}

interface TallyProps {
  state: MatchState;
  five: MyFive;
  phase: 'now' | 'next' | 'done';
  table: FiveTable | null;
  userId?: string;
}

/** What the five has earned, and where that puts them among the other fans. */
function Tally({ state, five, phase, table, userId }: TallyProps) {
  const waiting = phase === 'next' || !begun(five, state);
  const top = table?.loop === five.loop ? table.top : [];
  const listed = top.find((line) => line.userId === userId);
  // The table moves with every ball. Whoever is not on it has the place the server told them.
  const rank = waiting ? 0 : (listed?.rank ?? five.rank);
  const fans = Math.max(five.of, table?.loop === five.loop ? table.count : 0);
  const { mine } = standing(five, state);
  const rival = top.find((line) => line.userId !== userId);
  const gap = rival && (listed?.points ?? mine) - rival.points;
  const won = phase === 'done' && rank === 1 && fans > 1;
  const line = waiting
    ? `Locked in. Your five starts ${five.loop > state.loop ? 'with the next match.' : whenItStarts(state, five).replace(/^when (over \d+) starts/, 'with $1')}`
    : !rank
      ? ''
      : fans === 1
        ? phase === 'done'
          ? 'You were the only fan with a five.'
          : 'You are the only fan with a five so far.'
        : won
          ? 'You won this match'
          : phase === 'done' || gap === undefined
            ? ''
            : rank === 1
              ? gap > 0
                ? `You lead by ${number(gap)}`
                : `Level with ${rival!.name}`
              : gap < 0
                ? `${number(-gap)} behind ${rival!.name}`
                : '';
  return (
    <section className="tally" data-won={won || undefined} aria-labelledby="five-title">
      <h1 id="five-title">{phase === 'done' ? 'How it ended' : 'My Five'}</h1>
      <div className="tally__sides">
        <p>
          <span>Your points</span> <strong key={mine}>{number(mine)}</strong>
        </p>
        {rank > 0 && fans > 1 && (
          <p>
            <span>Of {fans} fans</span> <strong>{place(rank)}</strong>
          </p>
        )}
      </div>
      {line && <p className="tally__line">{line}</p>}
    </section>
  );
}

/** One tap into the next match. */
function Again({ five, over, onAgain, onNew }: { five: Five; over: boolean; onAgain: (five: Five) => Promise<void>; onNew: () => void }) {
  const { busy, error, run } = useTask();
  return (
    <section className="again" aria-label="The next match">
      <p>{over ? 'Ready for another one?' : 'The next match is close. Be there from ball one.'}</p>
      <div className="again__ways">
        <button
          className="btn btn--primary"
          type="button"
          aria-disabled={busy}
          onClick={() => run(() => onAgain({ players: five.players, captain: five.captain, vice: five.vice }))}
        >
          Same five again
        </button>
        <button className="btn" type="button" onClick={onNew}>
          Pick a new five
        </button>
      </div>
      <p className="form__error" role="alert">
        {error}
      </p>
    </section>
  );
}

function Share({ match, five }: { match: MatchInfo; five: MyFive }) {
  const [said, setSaid] = useState('');
  const share = async () => {
    const url = new URL(matchLink(match.id, 'predict'), location.href).href;
    const text = `My Five scored ${number(five.points)} points in ${match.title}. Can you beat me?`;
    try {
      if (navigator.share) return await navigator.share({ title: 'Krikbuzz Live', text, url });
      await navigator.clipboard.writeText(`${text} ${url}`);
      setSaid('Copied. Now send it to a friend.');
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setSaid('That did not work on this phone.');
    }
  };
  return (
    <p className="share">
      <button className="link" type="button" onClick={() => void share()}>
        Challenge a friend
      </button>{' '}
      <span role="status">{said}</span>
    </p>
  );
}

function Mark({ five, name }: { five: Five; name: string }) {
  const times = timesOf(five, name);
  if (times === 1) return null;
  return (
    <abbr className="mark-c" title={times === 2 ? 'Captain, double points' : 'Vice-captain, one and a half times the points'}>
      {times === 2 ? 'C' : 'VC'}
    </abbr>
  );
}

function Squad({ match, state, five, gains }: { match: MatchInfo; state: MatchState; five: MyFive; gains: Fives['gains'] }) {
  const photos = usePhotos(match);
  const list = (
    <ol className="five">
      {five.players.map((name) => {
        const player = playerOf(match, name);
        const here = five.loop === state.loop;
        const now = here && player ? doing(match, state, player, null) : null;
        const gain = here ? gains.find((g) => g.player === name && g.seq === state.seq) : undefined;
        return (
          <li key={name} data-busy={now?.busy || undefined}>
            {photos && <Face name={name} photo={photos[player?.id ?? '']} />}
            <span className="five__who">
              <span className="five__name">
                <Who match={match} name={name} /> <Mark five={five} name={name} />
              </span>
              <small>{[sideOf(match, name), now?.text || (player && ROLES[player.role])].filter(Boolean).join(', ')}</small>
            </span>
            {gain && (
              <span className="pop" key={gain.seq} aria-hidden="true">
                {signed(gain.points)}
              </span>
            )}
            {here && five.base && <span className="five__points">{number(earnedBy(five, name, state.points, five.base))}</span>}
          </li>
        );
      })}
    </ol>
  );
  return (
    <>
      {list}
      {gains.length > 0 && (
        <section className="block" aria-labelledby="gains-title">
          <h2 id="gains-title">What they just did</h2>
          <ul className="gains">
            {gains.map(({ seq, player, points, why }) => (
              <li key={`${seq}.${player}`}>
                <strong data-bad={points < 0 || undefined}>{signed(points)}</strong> {player}, {why}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** What they have chosen so far survives a visit to the sign-in form. */
const draftKey = (match: MatchInfo) => `krikbuzz.five.${match.id}`;
function draftOf(match: MatchInfo): string[] {
  try {
    const names = JSON.parse(sessionStorage.getItem(draftKey(match)) ?? '[]') as string[];
    return names.filter((name) => playerOf(match, name)).slice(0, SIZE);
  } catch {
    return [];
  }
}

interface PickerProps {
  match: MatchInfo;
  state: MatchState;
  start: OverId;
  form: Form | null;
  user: User | null;
  onSave: (five: Five) => Promise<void>;
  onBack?: () => void;
}

function Picker({ match, state, start, form, user, onSave, onBack }: PickerProps) {
  const [players, setPlayers] = useState<string[]>(() => draftOf(match));
  const [leaders, setLeaders] = useState<{ captain?: string; vice?: string }>({});
  const [last, setLast] = useState(() => players.length === SIZE); // the step with the captain
  const [hint, setHint] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  const { busy, error, run } = useTask();
  useEffect(() => {
    try {
      sessionStorage.setItem(draftKey(match), JSON.stringify(players));
    } catch {
      // Not kept, that is all.
    }
  }, [players]);
  const step = (captain: boolean) => {
    setLast(captain);
    setHint('');
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  };

  // Until they choose, two lead who can still do most, and did best lately.
  const left = (name: string) => doing(match, state, playerOf(match, name)!, start).left;
  const byForm = players.toSorted((a, b) => left(b) - left(a) || (form?.points[b] ?? 0) - (form?.points[a] ?? 0));
  const known = (name?: string) => (name && players.includes(name) ? name : undefined);
  const captain = known(leaders.captain) ?? byForm.find((name) => name !== leaders.vice) ?? '';
  const vice = known(leaders.vice) ?? byForm.find((name) => name !== captain) ?? '';
  const five: Five = { players, captain, vice };

  const toggle = (name: string, team: MatchInfo['teams'][number]) => {
    setHint('');
    if (players.includes(name)) return setPlayers(players.filter((other) => other !== name));
    if (players.length === SIZE) return setHint('You have five. Take one out first.');
    if (players.filter((other) => team.players.some((p) => p.name === other)).length === PER_TEAM) {
      return setHint(`Three at most from ${team.name}.`);
    }
    setPlayers([...players, name]);
  };
  const lead = (role: 'captain' | 'vice', name: string) => {
    const other = role === 'captain' ? vice : captain;
    const mine = role === 'captain' ? captain : vice;
    // Taking the place of the other one swaps the two.
    const swapped = other === name ? mine : other;
    setLeaders(role === 'captain' ? { captain: name, vice: swapped } : { captain: swapped, vice: name });
  };
  const from = start.loop > state.loop ? 'from the first ball of the next match' : `from ${overName(start, state)}`;

  if (last && players.length === SIZE) {
    return (
      <section className="captain" aria-labelledby="pick-title">
        <h1 id="pick-title" ref={title} tabIndex={-1}>
          Who leads your five?
        </h1>
        <p className="lede">Your captain (C) earns double. Your vice-captain (VC) earns one and a half times.</p>
        <ol className="five">
          {players.map((name) => (
            <li key={name}>
              <span className="five__who">
                <span className="five__name">{name}</span>
                <small>{[sideOf(match, name), ROLES[playerOf(match, name)!.role]].join(', ')}</small>
              </span>
              <button className="lead" type="button" aria-pressed={name === captain} aria-label={`Captain: ${name}`} onClick={() => lead('captain', name)}>
                C
              </button>
              <button className="lead" type="button" aria-pressed={name === vice} aria-label={`Vice-captain: ${name}`} onClick={() => lead('vice', name)}>
                VC
              </button>
            </li>
          ))}
        </ol>
        <p className="hint">Your five counts {from}. You can’t change it once it is locked in.</p>
        <p className="form__error" role="alert">
          {error}
        </p>
        <div className="again__ways">
          {user ? (
            <button className="btn btn--primary" type="button" aria-disabled={busy} onClick={() => run(() => onSave(five))}>
              {busy ? 'Locking in' : 'Lock in my five'}
            </button>
          ) : (
            <a className="btn btn--primary" href="#account">
              Sign in to play
            </a>
          )}
          <button className="btn" type="button" onClick={() => step(false)}>
            Change players
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="pick" aria-labelledby="pick-title">
      <h1 id="pick-title" ref={title} tabIndex={-1}>
        Pick your five
      </h1>
      <p className="lede">
        Every run, wicket and catch of theirs earns you points, {from}. Then climb the table of all fans.
      </p>
      <div className="again__ways">
        <button
          className="btn"
          type="button"
          onClick={() => {
            const { players: names, ...rest } = surprise(match, state, start);
            setPlayers(names);
            setLeaders(rest);
            step(true);
          }}
        >
          Surprise me
        </button>
        {onBack && (
          <button className="btn" type="button" onClick={onBack}>
            Back
          </button>
        )}
      </div>
      <div className="pick__teams">
        {match.teams.map((team) => {
          const taken = team.players.filter(({ name }) => players.includes(name)).length;
          const full = taken === PER_TEAM || players.length === SIZE;
          return (
            <section className="block" key={team.id} aria-labelledby={`side-${team.id}`}>
              <h2 className="pick__team" id={`side-${team.id}`}>
                {team.name}{' '}
                <span>
                  {taken} of {PER_TEAM}
                </span>
              </h2>
              <ul className="pick__list">
                {team.players.map((player, i) => (
                  <Choice
                    key={player.name}
                    player={player}
                    at={i}
                    picked={players.includes(player.name)}
                    full={full}
                    now={doing(match, state, player, start)}
                    form={form}
                    onTap={() => toggle(player.name, team)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <div className="tray">
        <p className="tray__hint" role="status">
          {hint}
        </p>
        <ol className="tray__slots" aria-label={`${players.length} of ${SIZE} picked`}>
          {Array.from({ length: SIZE }, (_, i) => (
            <li key={i} data-full={players[i] ? '' : undefined}>
              {players[i] ? surname(players[i]) : <span aria-hidden="true">{i + 1}</span>}
            </li>
          ))}
        </ol>
        <button
          className="btn btn--primary"
          type="button"
          aria-disabled={players.length < SIZE}
          onClick={() => (players.length < SIZE ? setHint(`Pick ${SIZE - players.length} more.`) : step(true))}
        >
          {players.length < SIZE ? `${players.length} of ${SIZE}` : 'Next'}
        </button>
      </div>
    </section>
  );
}

interface ChoiceProps {
  player: Player;
  at: number;
  picked: boolean;
  full: boolean;
  now: ReturnType<typeof doing>;
  form: Form | null;
  onTap: () => void;
}

const LEFT = ['Nothing left to do', 'Can only take catches'];

function Choice({ player, at, picked, full, now, form, onTap }: ChoiceProps) {
  const role = `${ROLES[player.role]}, no. ${at + 1}`;
  return (
    <li>
      <button className="choice" type="button" aria-pressed={picked} aria-disabled={!picked && full} data-left={now.left} onClick={onTap}>
        <span className="five__who">
          <span className="five__name">{player.name}</span>
          <small>{[now.text || role, now.left < 2 && LEFT[now.left]].filter(Boolean).join('. ')}</small>
        </span>
        {form && form.matches > 0 && (
          <span className="choice__form">
            {form.points[player.name] ?? 0}
            <small>a match</small>
          </span>
        )}
        <span className="choice__tick" aria-hidden="true" />
      </button>
    </li>
  );
}

function Table({ table, state, play, me, user }: { table: FiveTable | null; state: MatchState; play: MatchStatus | null; me?: MyFive; user: User | null }) {
  const current = table?.loop === state.loop ? table : null;
  const listed = current?.top.some(({ userId }) => userId === user?.id);
  const own = me && user && !listed && me.rank > 0 && { rank: me.rank, userId: user.id, name: user.name, points: standing(me, state).mine, captain: me.captain };
  const over = state.result !== null || play?.phase === 'finished';
  return (
    <section className="block" aria-labelledby="fives-title">
      <h2 id="fives-title">{over ? 'Final table' : 'This match'}</h2>
      {!table ? (
        <div role="status">
          <p className="visually-hidden">Loading the table</p>
          <div className="skel skel--row" />
        </div>
      ) : !current?.top.length ? (
        <p className="note">Nobody has a five in this match yet. The first one takes the lead.</p>
      ) : (
        <table className="table table--board">
          <thead>
            <tr>
              <th scope="col">Rank</th>
              <th scope="col">Fan</th>
              <th scope="col">Points</th>
            </tr>
          </thead>
          <tbody>
            {[...current.top, ...(own ? [own] : [])].map((line) => (
              <tr key={line.userId} className={line.userId === user?.id ? 'is-you' : undefined}>
                <td>{line.rank}</td>
                <th scope="row">
                  {line.name}
                  <small>
                    {line.userId === user?.id && 'You, '}captain {surname(line.captain)}
                  </small>
                </th>
                <td>
                  <span>{number(line.points)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {current && current.count > 0 && <p className="note">{plural(current.count, 'fan')} {over ? 'played this match.' : 'in this match. It moves with every ball.'}</p>}
      {table?.last && (
        <p className="note">
          {table.last.name} won the last match with {number(table.last.points)} points.
        </p>
      )}
    </section>
  );
}

const RULES: [string, number][] = [
  ['Every run', 1],
  ['A four, on top of the runs', POINTS.four],
  ['A six, on top of the runs', POINTS.six],
  ['Reaching 50', POINTS.fifty],
  ['Reaching 100', POINTS.hundred],
  ['Out without a run', POINTS.duck],
  ['A wicket', POINTS.wicket],
  ['If it was bowled or lbw, on top', POINTS.direct],
  ['The third wicket, on top', POINTS.thirdWicket],
  ['A ball without a run', POINTS.dot],
  ['A whole over without a run', POINTS.maiden],
  ['A catch', POINTS.catch],
  ['A run out or stumping', POINTS.runOut],
];

function Rules() {
  return (
    <details className="card rules">
      <summary>How points work</summary>
      <table className="table">
        <thead className="visually-hidden">
          <tr>
            <th scope="col">What</th>
            <th scope="col">Points</th>
          </tr>
        </thead>
        <tbody>
          {RULES.map(([what, points]) => (
            <tr key={what}>
              <th scope="row">{what}</th>
              <td>{signed(points)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">The captain earns double, the vice-captain one and a half times. A five counts from the over after you pick it, so nobody can pick what has already happened.</p>
      <p className="note">
        Something wrong with your points? Write to <ContactLink />
      </p>
    </details>
  );
}

/** Something that takes a moment and can fail, one at a time. */
function useTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (err) {
      setError((err as ApiError).message);
    }
    setBusy(false);
  };
  return { busy, error, run };
}

/** For the tab: what the five has right now, or null while none is playing. */
export function pointsNow(fives: Fives, state: MatchState | null, play: MatchStatus | null): number | null {
  if (!state || !currentInnings(state)) return null;
  const { now } = sorted(fives.mine, state, play);
  return now?.base ? standing(now, state).mine : null;
}
