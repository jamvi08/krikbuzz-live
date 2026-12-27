import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { LiveView } from './live.ts';
import { Waiting } from './LiveScreen.tsx';
import {
  BUCKETS,
  lastOver,
  nextOver,
  overName,
  sameOver,
  type Bucket,
  type Picks,
  type Prediction,
  whenItStarts,
} from './predictions.ts';
import { currentInnings } from './scoring.ts';
import type { ApiError, User } from './session.ts';
import type { MatchState, OverId, Standing } from './types.ts';

interface Props {
  view: LiveView;
  retry: () => void;
  user: User | null;
  picks: Picks;
}

export function PredictScreen({ view, retry, user, picks }: Props) {
  const { match, state } = view;
  if (!match || !state) return <Waiting failures={view.failures} retry={retry} />;
  const over = nextOver(match, state, view.play);
  return (
    <div className="predict">
      <div>
        <h1>Predict the next over</h1>
        <p className="lede">Score 10 points for the right range and 3 for the one beside it.</p>
        {!over ? (
          <p className="picked">There is no over left to predict in this match.</p>
        ) : user ? (
          <NextOver over={over} state={state} picks={picks} />
        ) : (
          <a className="btn btn--primary" href="#account">
            Sign in to predict
          </a>
        )}
        {user && <YourPicks state={state} picks={picks} />}
      </div>
      <Leaderboard top={view.leaderboard} me={user && (picks.mine?.standing ?? null)} userId={user?.id} />
    </div>
  );
}

function NextOver({ over, state, picks }: { over: OverId; state: MatchState; picks: Picks }) {
  const saved = picks.mine?.predictions.find((p) => sameOver(p, over));
  const [choice, setChoice] = useState<Bucket | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);

  // A choice is for one over. When that over starts, nobody should save it for the next by accident.
  const key = `${over.loop}.${over.innings}.${over.over}`;
  const [shown, setShown] = useState(key);
  if (shown !== key) {
    setShown(key);
    setChoice(null);
    if (!busy) setError(choice ? `Too late, that over has started. Pick again for ${overName(over, state)}.` : '');
  }

  // Saving removes the button that had the focus, so move it to what replaced the form.
  const justSaved = useRef(false);
  useEffect(() => {
    if (saved && justSaved.current) box.current?.focus();
    justSaved.current = false;
  }, [saved]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!choice) return setError('Pick a range first.');
    setBusy(true);
    setError('');
    justSaved.current = true;
    try {
      await picks.save(over, choice);
    } catch (err) {
      justSaved.current = false;
      setError((err as ApiError).message);
    }
    setBusy(false);
  };

  if (saved) {
    return (
      <div className="picked" ref={box} tabIndex={-1}>
        <p>
          You picked <strong>{saved.bucket}</strong> for {overName(over, state)}.
        </p>
        <p className="note">You can predict again {whenItStarts(state, over)}</p>
      </div>
    );
  }
  return (
    <form className="form" onSubmit={submit} noValidate aria-busy={busy}>
      <fieldset className="seg" aria-describedby="deadline">
        <legend>Runs in {overName(over, state)}</legend>
        {BUCKETS.map(([bucket, spoken]) => (
          <label key={bucket}>
            <input
              type="radio"
              name="bucket"
              value={bucket}
              aria-label={spoken}
              checked={choice === bucket}
              onChange={() => {
                setChoice(bucket);
                setError('');
              }}
            />
            <span>{bucket}</span>
          </label>
        ))}
      </fieldset>
      <p className="hint" id="deadline">
        Closes {whenItStarts(state, over)} You can’t change it once saved.
      </p>
      <div>
        <p className="form__error" role="alert">
          {error}
        </p>
        <button className="btn btn--primary" type="submit" aria-disabled={busy}>
          {busy ? 'Saving' : 'Save prediction'}
        </button>
      </div>
    </form>
  );
}

const SHOWN = 5;

function YourPicks({ state, picks }: { state: MatchState; picks: Picks }) {
  const { mine, failed, reload } = picks;
  return (
    <section className="block" aria-labelledby="picks-title">
      <h2 id="picks-title">Your predictions</h2>
      {mine === null ? (
        failed ? (
          <>
            <p className="note" role="alert">
              We could not load your predictions.
            </p>
            <button className="btn" type="button" onClick={reload}>
              Try again
            </button>
          </>
        ) : (
          <div className="skel skel--row" />
        )
      ) : mine.predictions.length === 0 ? (
        <p className="note">None yet. Your picks and points will show here.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Over</th>
              <th scope="col">Pick</th>
              <th scope="col">Runs</th>
              <th scope="col">Points</th>
            </tr>
          </thead>
          <tbody>
            {mine.predictions.slice(0, SHOWN).map((p) => (
              <Row key={`${p.loop}.${p.innings}.${p.over}`} prediction={p} state={state} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Row({ prediction: p, state }: { prediction: Prediction; state: MatchState }) {
  const inPlay = sameOver(p, lastOver(state));
  let points: string | number = p.points ?? (inPlay ? 'In play' : 'Waiting');
  if (p.points !== null && p.runs === null) points = 'Not bowled';
  return (
    <tr>
      <th scope="row">
        {p.over}
        {p.loop === state.loop && p.innings === currentInnings(state).number ? null : (
          <small>
            {p.innings === 1 ? 'First' : 'Second'} innings
            {p.loop < state.loop ? ', earlier match' : p.loop > state.loop ? ', next match' : ''}
          </small>
        )}
      </th>
      <td>{p.bucket}</td>
      <td>{p.runs ?? (inPlay ? currentInnings(state).over.runs : '')}</td>
      <td className={typeof points === 'string' ? 'word' : p.points === 10 ? 'won' : undefined}>{points}</td>
    </tr>
  );
}

function Leaderboard({ top, me, userId }: { top: Standing[] | null; me: Standing | null; userId?: string }) {
  const listed = top?.some((line) => line.userId === userId);
  return (
    <section className="block" aria-labelledby="board-title">
      <h2 id="board-title">Leaderboard</h2>
      {top === null ? (
        <div role="status">
          <p className="visually-hidden">Loading the leaderboard</p>
          <div className="skel skel--row" />
          <div className="skel skel--row" />
        </div>
      ) : top.length === 0 && !me ? (
        <p className="note">Nobody has predicted yet. The first pick takes the lead.</p>
      ) : (
        <>
          <table className="table table--board">
            <thead>
              <tr>
                <th scope="col">Rank</th>
                <th scope="col">Fan</th>
                <th scope="col">Points</th>
              </tr>
            </thead>
            <tbody>
              {top.map((line) => (
                <Place key={line.userId} line={line} you={line.userId === userId} />
              ))}
              {me && !listed && <Place line={me} you />}
            </tbody>
          </table>
          <p className="note">Updates after every over.</p>
        </>
      )}
    </section>
  );
}

function Place({ line, you }: { line: Standing; you: boolean }) {
  return (
    <tr className={you ? 'is-you' : undefined}>
      <td>{line.rank}</td>
      <th scope="row">
        {line.name}
        {you && <small>You</small>}
      </th>
      <td>
        <span>{line.points}</span>
      </td>
    </tr>
  );
}
