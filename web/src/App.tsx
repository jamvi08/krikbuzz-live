import { useEffect, useState } from 'react';
import { ballSymbol, currentInnings, describeBall, oversText, runRate } from '../../shared/scoring.ts';
import type { Ball, BatterLine, BowlerLine, Innings, MatchInfo, MatchState } from '../../shared/types.ts';
import type { LiveView } from './live.ts';
import { useLiveMatch } from './useLiveMatch.ts';

export function App() {
  const { view, retry } = useLiveMatch('demo');
  const { match, state, balls } = view;
  return (
    <>
      <header className="top">
        <h1>Krikbuzz Live</h1>
        <Connection view={view} />
      </header>
      <main>
        {match && state ? (
          <>
            <div className="col">
              <Board match={match} state={state} />
              <AtTheCrease inn={currentInnings(state)} />
              <Scorecard match={match} state={state} />
            </div>
            <Feed match={match} balls={balls} />
            <Announcer match={match} ball={balls[0]} />
          </>
        ) : view.failures >= 3 ? (
          <section className="card message" role="alert">
            <h2>We can’t reach the match</h2>
            <p>Check your connection. We’re still trying in the background.</p>
            <button onClick={retry}>Try again now</button>
          </section>
        ) : (
          <div className="col" role="status" aria-label="Loading the match">
            <div className="skeleton tall" />
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        )}
      </main>
    </>
  );
}

function Connection({ view }: { view: LiveView }) {
  const { status, caughtUp } = view;
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!caughtUp) return;
    setNotice(`Caught up on ${caughtUp.count} missed ${caughtUp.count === 1 ? 'ball' : 'balls'}`);
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [caughtUp]);
  const label = status === 'live' ? notice || 'Live' : status === 'connecting' ? 'Connecting…' : 'Reconnecting…';
  return (
    <p className={`pill ${status}`} role="status">
      {label}
    </p>
  );
}

function Board({ match, state }: { match: MatchInfo; state: MatchState }) {
  const inn = currentInnings(state);
  const team = (id: string) => match.teams.find((t) => t.id === id)!;
  const first = state.innings[0]!;
  const ballsLeft = match.overs * 6 - inn.balls;
  const needed = inn.target === null ? 0 : inn.target - inn.runs;
  return (
    <section className="board" aria-label="Scoreboard">
      <p className="board-meta">
        {match.title}
        <span>
          {match.venue}, match {state.loop}
        </span>
      </p>
      <div className="score">
        <span className="team">{team(inn.batting).short}</span>
        <span className="runs">
          {inn.runs}/{inn.wickets}
        </span>
        <span className="overs">
          {oversText(inn.balls)} <small>overs</small>
        </span>
      </div>
      <p className="board-line">
        <span>Run rate {runRate(inn.runs, inn.balls).toFixed(2)}</span>
        {inn.number === 2 && (
          <span>
            {team(first.batting).short} {first.runs}/{first.wickets} ({oversText(first.balls)})
          </span>
        )}
      </p>
      <p className="situation">
        {state.result ??
          (inn.target === null
            ? inn.done
              ? `Innings over. ${team(inn.bowling).name} need ${inn.runs + 1} to win`
              : `${team(inn.batting).name} are batting first`
            : `Need ${needed} from ${ballsLeft} balls, required rate ${runRate(needed, ballsLeft).toFixed(2)}`)}
      </p>
      <div className="this-over">
        <h2>Over {inn.over.number || 1}</h2>
        <ol>
          {inn.over.balls.map((symbol, i) => (
            <li key={i}>
              <Chip symbol={symbol} />
            </li>
          ))}
        </ol>
        {inn.freeHit && <strong className="free-hit">Free hit</strong>}
      </div>
    </section>
  );
}

function Chip({ symbol }: { symbol: string }) {
  const kind = symbol === 'W' ? 'wicket' : symbol === '6' ? 'six' : symbol === '4' ? 'four' : symbol === '0' ? 'dot' : '';
  return <span className={`chip ${kind}`}>{symbol}</span>;
}

const strikeRate = (b: BatterLine) => (b.balls ? ((b.runs * 100) / b.balls).toFixed(1) : '–');

function Batters({ lines, striker, showOut }: { lines: BatterLine[]; striker?: string | null; showOut?: boolean }) {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Batter</th>
          <th scope="col"><abbr title="Runs">R</abbr></th>
          <th scope="col"><abbr title="Balls">B</abbr></th>
          <th scope="col">4s</th>
          <th scope="col">6s</th>
          <th scope="col"><abbr title="Strike rate">SR</abbr></th>
        </tr>
      </thead>
      <tbody>
        {lines.map((b) => (
          <tr key={b.name}>
            <th scope="row">
              {b.name}
              {b.name === striker && <span className="on-strike" role="img" aria-label="on strike" />}
              {showOut && <small>{b.out ? howOut(b.out) : 'not out'}</small>}
            </th>
            <td className="main">{b.runs}</td>
            <td>{b.balls}</td>
            <td>{b.fours}</td>
            <td>{b.sixes}</td>
            <td>{strikeRate(b)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function howOut({ kind, bowler, fielder }: NonNullable<BatterLine['out']>) {
  switch (kind) {
    case 'caught':
      return `c ${fielder} b ${bowler}`;
    case 'stumped':
      return `st ${fielder} b ${bowler}`;
    case 'runout':
      return `run out (${fielder})`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'bowled':
      return `b ${bowler}`;
  }
}

function Bowlers({ lines }: { lines: BowlerLine[] }) {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Bowler</th>
          <th scope="col"><abbr title="Overs">O</abbr></th>
          <th scope="col"><abbr title="Maidens">M</abbr></th>
          <th scope="col"><abbr title="Runs">R</abbr></th>
          <th scope="col"><abbr title="Wickets">W</abbr></th>
          <th scope="col"><abbr title="Economy">Econ</abbr></th>
        </tr>
      </thead>
      <tbody>
        {lines.map((b) => (
          <tr key={b.name}>
            <th scope="row">{b.name}</th>
            <td>{oversText(b.balls)}</td>
            <td>{b.maidens}</td>
            <td>{b.runs}</td>
            <td className="main">{b.wickets}</td>
            <td>{b.balls ? runRate(b.runs, b.balls).toFixed(2) : '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AtTheCrease({ inn }: { inn: Innings }) {
  const batting = inn.batters.filter((b) => !b.out);
  const bowling = inn.bowlers.filter((b) => b.name === inn.over.bowler);
  return (
    <section className="card" aria-label="At the crease">
      <Batters lines={batting} striker={inn.striker} />
      {bowling.length > 0 && <Bowlers lines={bowling} />}
      <p className="muted">
        Partnership {inn.partnership.runs} from {inn.partnership.balls} balls
      </p>
    </section>
  );
}

function Scorecard({ match, state }: { match: MatchInfo; state: MatchState }) {
  return (
    <>
      {state.innings.map((inn) => {
        const { wide, noball, bye, legbye } = inn.extras;
        return (
          <details className="card" key={`${state.loop}-${inn.number}`}>
            <summary>
              {match.teams.find((t) => t.id === inn.batting)!.name} scorecard
              <span>
                {inn.runs}/{inn.wickets}
              </span>
            </summary>
            <Batters lines={inn.batters} striker={inn.done ? null : inn.striker} showOut />
            <p className="muted">
              Extras {wide + noball + bye + legbye} (wides {wide}, no-balls {noball}, byes {bye}, leg-byes {legbye})
            </p>
            <Bowlers lines={inn.bowlers} />
          </details>
        );
      })}
    </>
  );
}

function Feed({ match, balls }: { match: MatchInfo; balls: Ball[] }) {
  const short = (b: Ball) => {
    const first = b.loop % 2 === 1 ? 0 : 1;
    return match.teams[b.innings === 1 ? first : 1 - first]!.short;
  };
  return (
    <section className="card feed" aria-labelledby="feed-title">
      <h2 id="feed-title">Ball by ball</h2>
      {balls.length === 0 && <p className="muted">The first ball is on its way.</p>}
      <ol>
        {balls.map((b) => (
          <li key={b.seq}>
            {b.legal && b.score.overs.endsWith('.0') && (
              <p className="over-end">
                End of over {b.over}
                <span>
                  {short(b)} {b.score.runs}/{b.score.wickets}
                </span>
              </p>
            )}
            <div className="ball">
              <span className="ball-no">
                {b.over - 1}.{b.ball}
              </span>
              <Chip symbol={ballSymbol(b)} />
              <p>
                <span className="muted">
                  {b.bowler} to {b.batter}
                </span>
                {describeBall(b)}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Reads out only what matters; announcing every ball would never let a screen reader finish. */
function Announcer({ match, ball }: { match: MatchInfo; ball: Ball | undefined }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!ball) return;
    const big = ball.wicket || ball.runsBat >= 4;
    const overEnd = ball.legal && ball.score.overs.endsWith('.0');
    if (!big && !overEnd) return;
    const score = `${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`;
    setText(big ? `${describeBall(ball)} ${score}` : `End of over ${ball.over}. ${score}`);
  }, [match, ball]);
  return (
    <p className="visually-hidden" aria-live="polite">
      {text}
    </p>
  );
}
