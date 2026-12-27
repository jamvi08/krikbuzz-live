import { useState } from 'react';
import { currentInnings, describeBall, oversText, plural, readyForNextBall, surname, symbolName, teamById } from '../scoring.ts';
import type { Extra, Innings, MatchInfo, Player, WicketKind } from '../types.ts';
import { scoreBall, undoBall, type Details, type Play } from './api.ts';
import { Choice, useAction } from './parts.tsx';

const EXTRAS: [Extra, string][] = [
  ['wide', 'Wide'],
  ['noball', 'No-ball'],
  ['bye', 'Bye'],
  ['legbye', 'Leg-bye'],
];

/** What the numbers mean, once an extra is chosen. */
const HINTS: Record<Extra | '', string> = {
  '': 'Tap the runs. That scores the ball at once.',
  wide: 'A wide. How many did they run besides? Tap 0 for only the wide.',
  noball: 'A no-ball. How many came off the bat? Tap 0 for only the no-ball.',
  bye: 'Byes. How many did they run?',
  legbye: 'Leg-byes. How many did they run?',
};

/** The most and the fewest runs that are possible with each. The server checks it too. */
const RUNS: Record<Extra | '', [from: number, to: number]> = { '': [0, 6], wide: [0, 4], noball: [0, 6], bye: [1, 6], legbye: [1, 6] };

/** Scoring by hand: one tap for an ordinary ball. */
export function Scorer({ data: { settings, match, state, recent }, put }: { data: Details; put: (data: Details) => void }) {
  const inn = currentInnings(readyForNextBall(match, state));
  const over = Math.floor(inn.balls / 6) + 1;
  const newOver = inn.over.number !== over;
  // A choice of bowler is for one over.
  const key = `${inn.number}.${over}.${state.loop}`;
  const [picked, setPicked] = useState({ key: '', bowler: '' });
  const bowler = newOver ? (picked.key === key ? picked.bowler : '') : inn.over.bowler!;
  const pick = (name: string) => setPicked({ key, bowler: name });

  const [extra, setExtra] = useState<Extra | ''>('');
  const [out, setOut] = useState(false);
  const [said, setSaid] = useState('');
  const { busy, error, run } = useAction();

  const score = (play: Partial<Play>) =>
    run(async () => {
      const next = await scoreBall(settings.id, state.seq, { bowler, extra, runs: 0, wicket: null, ...play });
      setExtra('');
      setOut(false);
      setSaid(next.ball ? describeBall(next.ball) : '');
      put(next);
    });
  const undo = () =>
    run(async () => {
      const last = recent.at(-1);
      put(await undoBall(settings.id, state.seq));
      setExtra('');
      setOut(false);
      setSaid(last ? `Taken back: ${describeBall(last)}` : '');
    });

  const [from, to] = RUNS[extra];
  return (
    <div className="scorer" aria-busy={busy}>
      <Crease inn={inn} over={over} />
      {!bowler && <Bowlers match={match} inn={inn} over={over} onPick={pick} />}
      {bowler && (
        <>
          <p className="scorer__bowler">
            <span>{bowler} bowls</span>
            {newOver && (
              <button className="linklike" type="button" onClick={() => pick('')}>
                Change
              </button>
            )}
          </p>
          {inn.freeHit && <p className="free-hit">This is a free hit: only a run out counts</p>}
          <div className="extras" role="group" aria-label="Extras">
            {EXTRAS.map(([id, label]) => (
              <button key={id} className="pill" type="button" aria-pressed={extra === id} onClick={() => setExtra(extra === id ? '' : id)}>
                {label}
              </button>
            ))}
          </div>
          {out ? (
            <Wicket match={match} inn={inn} extra={extra} busy={busy} onSave={(play) => void score(play)} onCancel={() => setOut(false)} />
          ) : (
            <>
              <p className="scorer__hint">{HINTS[extra]}</p>
              <div className="pad" role="group" aria-label="Runs">
                {[0, 1, 2, 3, 4, 5, 6].map((runs) => (
                  <button
                    key={runs}
                    className="pad__key"
                    type="button"
                    aria-label={extra ? plural(runs, 'run') : symbolName(String(runs))}
                    disabled={runs < from || runs > to}
                    aria-disabled={busy}
                    onClick={() => void score({ runs })}
                  >
                    {runs}
                  </button>
                ))}
                <button className="pad__key pad__key--out" type="button" onClick={() => setOut(true)}>
                  Out
                </button>
              </div>
            </>
          )}
        </>
      )}
      <p className="form__error" role="alert">
        {error}
      </p>
      <div className="scorer__foot">
        <p role="status">{said}</p>
        <button className="btn" type="button" aria-disabled={busy || recent.length === 0} onClick={() => recent.length > 0 && void undo()}>
          Undo
        </button>
      </div>
    </div>
  );
}

/** Who is playing the next ball. */
function Crease({ inn, over }: { inn: Innings; over: number }) {
  return (
    <>
      <h2>
        {inn.number === 2 && inn.balls === 0 ? 'Second innings' : `Over ${over}, ball ${(inn.balls % 6) + 1}`}
      </h2>
      <ul className="crease">
        {[inn.striker, inn.nonStriker].map((name, i) => {
          const line = inn.batters.find((batter) => batter.name === name);
          return (
            line && (
              <li key={line.name}>
                <span>
                  {line.name}
                  {i === 0 && <small>on strike</small>}
                </span>
                <strong>
                  {line.runs} <small>({line.balls})</small>
                </strong>
              </li>
            )
          );
        })}
      </ul>
    </>
  );
}

function Bowlers({ match, inn, over, onPick }: { match: MatchInfo; inn: Innings; over: number; onPick: (name: string) => void }) {
  const able = teamById(match, inn.bowling).players.filter(({ name, bowls }) => bowls && name !== inn.over.bowler);
  return (
    <div className="bowlers" role="group" aria-labelledby="bowlers-title">
      <p id="bowlers-title">Who bowls over {over}?</p>
      {able.map(({ name }) => {
        const line = inn.bowlers.find((one) => one.name === name);
        return (
          <button key={name} type="button" onClick={() => onPick(name)}>
            {name} {line && <small>{`${line.wickets}/${line.runs} in ${oversText(line.balls)}`}</small>}
          </button>
        );
      })}
    </div>
  );
}

const WAYS: [WicketKind, string][] = [
  ['caught', 'Caught'],
  ['bowled', 'Bowled'],
  ['lbw', 'LBW'],
  ['runout', 'Run out'],
  ['stumped', 'Stumped'],
];
const keeperOf = (players: Player[]) => players.find(({ role }) => role === 'wk')?.name ?? '';

function Wicket({ match, inn, extra, busy, onSave, onCancel }: { match: MatchInfo; inn: Innings; extra: Extra | ''; busy: boolean; onSave: (play: Partial<Play>) => void; onCancel: () => void }) {
  const only = extra !== '' || inn.freeHit;
  const [chosen, setChosen] = useState<WicketKind>('caught');
  const kind = only ? 'runout' : chosen;
  const [who, setWho] = useState(inn.striker!);
  const [runs, setRuns] = useState('0');
  const fielders = teamById(match, inn.bowling).players;
  const [fielder, setFielder] = useState('');
  const [missing, setMissing] = useState(false);
  const needsFielder = kind === 'caught' || kind === 'runout' || kind === 'stumped';
  const by = fielder || (kind === 'stumped' ? keeperOf(fielders) : '');
  const byes = extra === 'bye' || extra === 'legbye';

  const save = () => {
    if (needsFielder && !by) return setMissing(true);
    onSave({
      runs: kind === 'runout' ? Math.max(Number(runs), byes ? 1 : 0) : 0,
      wicket: { kind, player: kind === 'runout' ? who : inn.striker!, fielder: needsFielder ? by : '' },
    });
  };
  return (
    <div className="sure">
      {only ? <p>{inn.freeHit && !extra ? 'On a free hit' : 'With an extra'}, a batter can only be run out.</p> : <Choice name="kind" label="How?" value={kind} options={WAYS} onChange={setChosen} />}
      {kind === 'runout' && (
        <>
          <Choice name="who" label="Who is out?" value={who} options={[inn.striker!, inn.nonStriker!].map((name) => [name, surname(name)] as const)} onChange={setWho} />
          <Choice
            name="ran"
            label="Runs they finished before that"
            value={byes && runs === '0' ? '1' : runs}
            options={(byes ? ['1', '2', '3'] : ['0', '1', '2', '3']).map((n) => [n, n] as const)}
            onChange={setRuns}
          />
        </>
      )}
      {needsFielder && (
        <div className="field">
          <label htmlFor="fielder">{kind === 'caught' ? 'Who took the catch?' : 'Which fielder?'}</label>
          <select id="fielder" className="input" value={by} aria-invalid={missing || undefined} onChange={({ target }) => { setFielder(target.value); setMissing(false); }}>
            <option value="" disabled>
              Choose a player
            </option>
            {fielders.map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          {missing && (
            <p className="form__error" role="alert">
              Choose the fielder first.
            </p>
          )}
        </div>
      )}
      <div className="row">
        <button className="btn btn--primary" type="button" aria-disabled={busy} onClick={save}>
          Save the wicket
        </button>
        <button className="btn" type="button" onClick={onCancel}>
          Not out
        </button>
      </div>
    </div>
  );
}
