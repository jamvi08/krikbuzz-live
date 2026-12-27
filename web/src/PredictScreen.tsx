import { useEffect, useRef, useState } from 'react';
import { number, type Fives } from './fives.ts';
import type { LiveView } from './live.ts';
import { Waiting } from './LiveScreen.tsx';
import { MyFive, pointsNow } from './MyFive.tsx';
import {
  BUCKETS,
  bucketOf,
  lastOver,
  nextOver,
  overName,
  sameOver,
  soFar,
  streak,
  type Bucket,
  type Picks,
  type Prediction,
  whenItStarts,
} from './predictions.ts';
import { currentInnings, plural } from './scoring.ts';
import type { ApiError, User } from './session.ts';
import type { Innings, MatchState, OverId, Standing } from './types.ts';

/** The two games: the runs of the next over, and five players for the rest of the match. */
export type Game = 'over' | 'five';

interface Props {
  view: LiveView;
  retry: () => void;
  user: User | null;
  picks: Picks;
  fives: Fives;
  game?: Game;
}

export function PredictScreen({ view, retry, user, picks, fives, game = 'over' }: Props) {
  const { match, state } = view;
  if (!match || !state) return <Waiting failures={view.failures} retry={retry} />;
  const points = pointsNow(fives, state, view.play);
  return (
    <>
      <nav className="games" aria-label="Games">
        <a href="#predict" aria-current={game === 'over' ? 'page' : undefined}>
          Next over
        </a>
        <a href="#predict/five" aria-current={game === 'five' ? 'page' : undefined}>
          My Five {points !== null && <span>{number(points)}</span>}
        </a>
      </nav>
      {game === 'five' ? <MyFive view={view} user={user} fives={fives} /> : <NextOverGame view={view} user={user} picks={picks} />}
      <p className="note free">Free to play. No money, no prizes.</p>
    </>
  );
}

function NextOverGame({ view, user, picks }: { view: LiveView; user: User | null; picks: Picks }) {
  const match = view.match!;
  const state = view.state!;
  const over = nextOver(match, state, view.play);
  return (
    <div className="predict">
      <div>
        <h1>Predict the next over</h1>
        <p className="lede">Score 10 points for the right range and 3 for the one beside it.</p>
        {user && picks.mine && <Run predictions={picks.mine.predictions} state={state} />}
        {!over ? (
          <p className="picked">There is no over left to predict in this match.</p>
        ) : (
          <NextOver over={over} state={state} picks={picks} signedIn={user !== null} />
        )}
        {user && <YourPicks state={state} picks={picks} />}
      </div>
      <Leaderboard top={view.leaderboard} me={user && (picks.mine?.standing ?? null)} userId={user?.id} />
    </div>
  );
}

const VERDICTS: Record<number, string> = { 10: 'Spot on', 3: 'So close', 0: 'Missed it' };

/** The pick whose over is being bowled, and how the last ones went. */
function Run({ predictions, state }: { predictions: Prediction[]; state: MatchState }) {
  const inn = currentInnings(state);
  const under = predictions.find((p) => p.points === null && sameOver(p, lastOver(state)));
  const scored = predictions.filter((p) => p.points !== null && p.runs !== null && p.loop >= state.loop - 1).slice(0, SHOWN);
  const [last] = scored;
  const right = streak(predictions);
  if (!under && !last) return null;
  return (
    <section className="run" aria-label="Your picks now">
      {under && <Meter bucket={under.bucket} inn={inn} />}
      {last && (
        <div className="run__last">
          <p key={`${last.loop}.${last.innings}.${last.over}`} className="verdict" data-points={last.points}>
            <strong>{VERDICTS[last.points!]}</strong> {plural(last.runs!, 'run')} in over {last.over} <span>+{last.points}</span>
          </p>
          <ol className="run__chips" aria-label="Points for your last picks, the oldest first">
            {scored.toReversed().map((p) => (
              <li key={`${p.loop}.${p.innings}.${p.over}`} data-points={p.points}>
                {p.points}
              </li>
            ))}
          </ol>
          {right > 1 && <p className="run__streak">{right} right in a row</p>}
        </div>
      )}
    </section>
  );
}

/** The runs of this over on the way to the range they picked. */
function Meter({ bucket, inn }: { bucket: Bucket; inn: Innings }) {
  const { number: over, runs } = inn.over;
  const left = 6 - (inn.balls % 6);
  return (
    <div className="meter">
      <p>
        Over {over} is on, and you said <strong>{bucket}</strong>
      </p>
      <div className="meter__zones" aria-hidden="true">
        {BUCKETS.map(([range]) => (
          <span key={range} data-picked={range === bucket || undefined} data-on={range === bucketOf(runs) || undefined}>
            {range}
          </span>
        ))}
        <i style={{ left: `${(Math.min(runs, 15.5) / 16) * 100}%` }} />
      </div>
      <p className="meter__now">
        <strong>{plural(runs, 'run')}</strong> so far, {plural(left, 'ball')} left. {soFar(bucket, runs)}.
      </p>
    </div>
  );
}

function NextOver({ over, state, picks, signedIn }: { over: OverId; state: MatchState; picks: Picks; signedIn: boolean }) {
  const saved = picks.mine?.predictions.find((p) => sameOver(p, over));
  const [busy, setBusy] = useState<Bucket | null>(null);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);

  // What went wrong with one over says nothing about the next.
  const key = `${over.loop}.${over.innings}.${over.over}`;
  const [shown, setShown] = useState(key);
  if (shown !== key) {
    setShown(key);
    if (!busy) setError('');
  }

  // Saving removes the button that had the focus, so move it to what replaced the buttons.
  const justSaved = useRef(false);
  useEffect(() => {
    if (saved && justSaved.current) box.current?.focus();
    justSaved.current = false;
  }, [saved]);

  const pick = async (choice: Bucket) => {
    if (!signedIn) return void (location.hash = '#account');
    if (busy) return;
    setBusy(choice);
    setError('');
    justSaved.current = true;
    try {
      await picks.save(over, choice);
    } catch (err) {
      justSaved.current = false;
      setError((err as ApiError).message);
    }
    setBusy(null);
  };

  const inn = currentInnings(state);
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
    <div className="bet" aria-busy={busy !== null}>
      <div className="bet__top">
        <h2 id="bet-title">Runs in {overName(over, state)}</h2>
        <Countdown inn={inn} />
      </div>
      <div className="bet__ways" role="group" aria-labelledby="bet-title" aria-describedby="deadline">
        {BUCKETS.map(([bucket, spoken]) => {
          const times = inn.done ? 0 : inn.overRuns.filter((runs) => bucketOf(runs) === bucket).length;
          const came = inn.overRuns.length > 0 && !inn.done && (times ? `came ${times === 1 ? 'once' : times === 2 ? 'twice' : `${times} times`}` : 'not yet');
          return (
            <button key={bucket} type="button" aria-label={came ? `${spoken}, ${came}` : spoken} data-busy={busy === bucket || undefined} onClick={() => void pick(bucket)}>
              {bucket}
              {came && <small>{came}</small>}
            </button>
          );
        })}
      </div>
      <p className="hint" id="deadline">
        Closes {whenItStarts(state, over)} One tap saves it, and you can’t change it.
      </p>
      {!signedIn && (
        <a className="btn btn--primary" href="#account">
          Sign in to predict
        </a>
      )}
      <p className="form__error" role="alert">
        {error}
      </p>
    </div>
  );
}

/** The six balls before the next over starts. The text says the same. */
function Countdown({ inn }: { inn: Innings }) {
  const bowled = inn.done || inn.over.number === inn.overRuns.length ? 6 : inn.balls % 6;
  return (
    <span className="countdown" aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => (
        <i key={i} data-gone={i < bowled || undefined} />
      ))}
    </span>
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
