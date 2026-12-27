import { useEffect, useState } from 'react';
import { Face, Who } from './Face.tsx';
import type { Gain } from './fives.ts';
import type { LiveView } from './live.ts';
import { when } from './matches.ts';
import { MomentBand, Show, Stands } from './Moment.tsx';
import type { Moment } from './moments.ts';
import { ROLES, usePhotos } from './players.ts';
import type { SavedMatch } from './saved.ts';
import { ballSymbol, currentInnings, describeBall, oversText, plural, runRate, situation, surname, symbolName, teamById } from './scoring.ts';
import { Batters, Bowlers, Scorecard } from './Scorecard.tsx';
import type { Ball, Innings, InningsSummary, MatchInfo, MatchState, MatchStatus } from './types.ts';
import { useWide } from './wide.ts';

interface Props {
  view: LiveView;
  retry: () => void;
  /** What to show instead when the live match cannot be reached. */
  saved?: SavedMatch | null;
  offline?: boolean;
  /** The big one that has just happened. */
  moment?: Moment | null;
  /** What their five did lately. */
  gains?: Gain[];
}

/** Not one that began before they came to this screen: they would only see its end. */
function useFresh(moment: Moment | null): Moment | null {
  const [before] = useState(moment?.seq);
  return moment?.seq === before ? null : moment;
}

export function LiveScreen({ view, retry, saved = null, offline = false, moment: latest = null, gains = [] }: Props) {
  const moment = useFresh(latest);
  const three = useWide('three');
  const { match, state, play, balls, lines, summary, lastResult } = view.state || !saved ? view : saved;
  if (match && state) {
    const old = !view.state || (view.status !== 'live' && (offline || view.failures >= 3));
    const inn = currentInnings(state);
    const phase = play?.phase ?? 'live';
    if (phase === 'upcoming') {
      return (
        <div className="live">
          <Fixture match={match} play={play!} old={old} />
          <LineUps match={match} />
        </div>
      );
    }
    // Staff can take back the ball that ended an innings. What was written about it is not true any more.
    const ended = summary && (summary.loop !== state.loop || state.innings[summary.innings - 1]?.done);
    return (
      <div className="live">
        <div className="live__now">
          <Score match={match} state={state} play={play} lastResult={lastResult} ball={balls[0]} old={old} moment={moment} gains={gains} />
          {phase !== 'finished' && (
            <>
              <ThisOver inn={inn} />
              <AtTheCrease match={match} inn={inn} />
            </>
          )}
        </div>
        <div className="live__card">
          {ended && <Summary summary={summary} loop={state.loop} />}
          <Scorecard match={match} state={state} open={phase === 'finished'} wide={three} />
        </div>
        <Feed match={match} inn={inn} balls={balls} lines={lines} />
        {view.state && <Announcer ball={balls[0]} />}
        {moment && <Show key={moment.seq} moment={moment} />}
      </div>
    );
  }
  return <Waiting failures={view.failures} retry={retry} />;
}

/** The score beside the chat and the questions, where there is room for both. */
export function ScoreBeside({ view, moment: latest, gains }: { view: LiveView; moment: Moment | null; gains: Gain[] }) {
  const moment = useFresh(latest);
  const { match, state, play, balls, lastResult } = view;
  if (!match || !state) return null;
  if (play?.phase === 'upcoming') return <Fixture match={match} play={play} old={false} beside />;
  return (
    <>
      <Score match={match} state={state} play={play} lastResult={lastResult} ball={balls[0]} old={view.status !== 'live' && view.failures >= 3} moment={moment} gains={gains} beside />
      {play?.phase !== 'finished' && <ThisOver inn={currentInnings(state)} />}
    </>
  );
}

/** A match that somebody asked for, and that is not shown (any more). */
export function Gone({ others }: { others: boolean }) {
  return (
    <section className="notice" role="status">
      <h1>This match is not on</h1>
      <p>It may have been taken off, or the link is wrong. If it comes back while you are here, it will show by itself.</p>
      {others && (
        <a className="btn btn--primary" href="#matches">
          See all matches
        </a>
      )}
    </section>
  );
}

/** What to show until the match has arrived. */
export function Waiting({ failures, retry, what = 'the match' }: { failures: number; retry: () => void; what?: string }) {
  if (failures >= 3) {
    return (
      <section className="notice" role="alert">
        <h1>We can’t reach {what}</h1>
        <p>Check your connection. We keep trying in the background.</p>
        <button className="btn" type="button" onClick={retry}>
          Try again
        </button>
      </section>
    );
  }
  return (
    <div role="status">
      <p className="visually-hidden">Loading {what}</p>
      <div className="skel skel--score" />
      <div className="skel skel--row" />
      <div className="skel skel--row" />
      <div className="skel skel--row" />
    </div>
  );
}

/** What the people who run the match have to say, such as why play has stopped. */
function word({ phase, note }: MatchStatus, over: boolean): string {
  if (phase === 'paused') return note ? `Paused: ${note}` : 'Play is paused';
  if (phase === 'finished' && !over) return note || 'The match was ended early.';
  return note;
}

/** In place of the scoreboard, until the match starts. */
function Fixture({ match, play, old, beside }: { match: MatchInfo; play: MatchStatus; old: boolean; beside?: boolean }) {
  const Title = beside ? 'h2' : 'h1';
  const [one, two] = match.teams;
  return (
    <section className="score score--soon" aria-labelledby="match-name">
      <Stands ball={undefined} />
      <div className="score__text">
        <p className="score__old" role="status">
          {old ? 'No connection.' : play.note}
        </p>
        <Title id="match-name">{match.title}</Title>
        <p className="score__venue">
          {match.venue}, {plural(match.overs, 'over')} a side
        </p>
        <p className="score__line">
          <span className="score__runs">
            {one.short} v {two.short}
          </span>
        </p>
        <p className="score__need">{play.startsAt ? `Starts ${when(play.startsAt)}` : 'Starts soon'}</p>
        <p className="score__last">It opens here by itself. You can already chat and pick your five.</p>
      </div>
    </section>
  );
}

function LineUps({ match }: { match: MatchInfo }) {
  const photos = usePhotos(match);
  return (
    <section className="block" aria-labelledby="teams-title">
      <h2 id="teams-title">The teams</h2>
      {match.teams.map(({ id, name, players }) => (
        <details className="card" key={id}>
          <summary>
            {name}
            <span className="card__score">{players.length} players</span>
          </summary>
          <ol className="lineup">
            {players.map((player) => (
              <li key={player.name}>
                {photos && <Face name={player.name} photo={photos[player.id ?? '']} />}
                <Who match={match} name={player.name} /> <span>{ROLES[player.role]}</span>
              </li>
            ))}
          </ol>
        </details>
      ))}
    </section>
  );
}

interface ScoreProps {
  match: MatchInfo;
  state: MatchState;
  play: MatchStatus | null;
  lastResult: LiveView['lastResult'];
  /** The last ball we know of. */
  ball: Ball | undefined;
  /** This is not live. */
  old: boolean;
  moment: Moment | null;
  gains: Gain[];
  /** It stands next to a screen with a title of its own. */
  beside?: boolean;
}

function Score({ match, state, play, lastResult, ball, old, moment, gains, beside }: ScoreProps) {
  const Title = beside ? 'h2' : 'h1';
  const inn = currentInnings(state);
  const batting = teamById(match, inn.batting);
  const left = match.overs * 6 - inn.balls;

  const rate: [string, string] = ['Run rate', runRate(inn.runs, inn.balls).toFixed(2)];
  const facts: [string, string | number][] =
    inn.target === null
      ? [rate, ['Balls left', left], ['Extras', Object.values(inn.extras).reduce((sum, n) => sum + n, 0)]]
      : [
          rate,
          state.result ? ['Balls left', left] : ['Required', runRate(inn.target - inn.runs, left).toFixed(2)],
          ['Target', inn.target],
        ];

  // A new match starts seconds after the last one ends, so its result stays up for two overs.
  const showLast = lastResult?.loop === state.loop - 1 && inn.number === 1 && inn.balls < 12;

  return (
    <section className="score" aria-labelledby="match-name">
      <Stands ball={ball} />
      <div className="score__text">
        <p className="score__old" role="status">
          {old ? ball && `No connection. Score from ${when(ball.ts)}.` : play && word(play, state.result !== null)}
        </p>
        <Title id="match-name">{match.title}</Title>
        <p className="score__venue">
          {match.venue}, {inn.number === 1 ? 'first' : 'second'} innings
        </p>
        <p className="score__line">
          <span className="score__team">{batting.short}</span>{' '}
          <span className="score__runs">
            {inn.runs}/{inn.wickets}
          </span>{' '}
          <span className="score__overs">
            {oversText(inn.balls)} <span>overs</span>
          </span>
        </p>
        <p className="score__need">{situation(match, state)}</p>
        {showLast && <p className="score__last">Last match: {lastResult!.text}</p>}
        <dl className="facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {moment && <MomentBand key={moment.seq} moment={moment} gain={gains.reduce((sum, { seq, points }) => (seq === moment.seq ? sum + points : sum), 0)} />}
    </section>
  );
}

function Chip({ symbol }: { symbol: string }) {
  const kind =
    symbol === 'W' ? ' chip--wicket' : symbol === '4' || symbol === '6' ? ' chip--boundary' : /^0$|[a-z]/.test(symbol) ? ' chip--quiet' : '';
  return (
    <span className={`chip${kind}${symbol.length > 2 ? ' chip--long' : ''}`} aria-hidden="true">
      {symbol}
    </span>
  );
}

function ThisOver({ inn }: { inn: Innings }) {
  return (
    <section className="block" aria-labelledby="over-title">
      <h2 id="over-title">Over {inn.over.number || 1}</h2>
      <ol className="over">
        {inn.over.balls.map((symbol, i) => (
          <li key={i}>
            <Chip symbol={symbol} />
            <span className="visually-hidden">{symbolName(symbol)}</span>
          </li>
        ))}
      </ol>
      {inn.freeHit && !inn.done && <p className="free-hit">Free hit next</p>}
    </section>
  );
}

function AtTheCrease({ match, inn }: { match: MatchInfo; inn: Innings }) {
  return (
    <section className="block" aria-labelledby="crease-title">
      <h2 id="crease-title">At the crease</h2>
      <Batters match={match} lines={inn.batters.filter((b) => !b.out)} striker={inn.striker} />
      {inn.over.bowler && <Bowlers match={match} lines={inn.bowlers.filter((b) => b.name === inn.over.bowler)} />}
      <p className="note">
        Partnership {inn.partnership.runs} from {plural(inn.partnership.balls, 'ball')}
      </p>
    </section>
  );
}

/** About the last innings that ended, until the next one does. */
function Summary({ summary, loop }: { summary: InningsSummary; loop: number }) {
  return (
    <section className="block" aria-labelledby="summary-title">
      <h2 id="summary-title">{summary.loop !== loop ? 'Last match' : summary.innings === 1 ? 'First innings' : 'Match summary'}</h2>
      <p className="summary__score">
        {summary.team} <span>{summary.score}</span>
      </p>
      <p>{summary.text}</p>
      <ol className="highlights" aria-label="Highlights">
        {summary.highlights.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ol>
      {summary.by === 'ai' && <p className="note">Written by AI. Every number comes from the scorecard.</p>}
    </section>
  );
}

const PAGE = 30;

function Feed({ match, inn, balls, lines }: { match: MatchInfo; inn: Innings; balls: Ball[]; lines: LiveView['lines'] }) {
  const [count, setCount] = useState(PAGE);

  /** What finished with this ball, if anything. `newer` is the ball bowled after it. */
  const finished = (ball: Ball, newer: Ball | undefined) => {
    if (newer ? newer.innings !== ball.innings || newer.loop !== ball.loop : inn.done) return 'End of innings';
    return ball.legal && ball.ball === 6 ? `End of over ${ball.over}` : null;
  };
  /** Teams take turns batting first from one match to the next. */
  const batting = (ball: Ball) => match.teams[(ball.loop + ball.innings) % 2 === 0 ? 0 : 1].short;

  return (
    <section className="block" aria-labelledby="feed-title">
      <h2 id="feed-title">Ball by ball</h2>
      {lines.size > 0 && <p className="note feed__by">Commentary by AI, from the ball data.</p>}
      {balls.length === 0 && <p className="note">The first ball is on its way.</p>}
      <ol className="feed">
        {balls.slice(0, count).map((ball, i) => {
          const end = finished(ball, balls[i - 1]);
          return (
            <li key={ball.seq}>
              {end && (
                <p className="mark">
                  {end}{' '}
                  <span>
                    {batting(ball)} {ball.score.runs}/{ball.score.wickets}
                  </span>
                </p>
              )}
              <div className="ball">
                <Chip symbol={ballSymbol(ball)} />
                <div>
                  <p className="ball__who">
                    <span className="ball__no">
                      {ball.over - 1}.{ball.ball}
                    </span>{' '}
                    {surname(ball.bowler)} to {surname(ball.batter)}
                  </p>
                  <p>{lines.get(ball.seq) ?? describeBall(ball)}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {balls.length > count && (
        <button className="btn" type="button" onClick={() => setCount(count + PAGE)}>
          Show older balls
        </button>
      )}
    </section>
  );
}

/** Reads out only what matters; announcing every ball would never let a screen reader finish. */
function Announcer({ ball }: { ball: Ball | undefined }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!ball) return;
    const big = ball.wicket || ball.runsBat >= 4;
    if (!big && !(ball.legal && ball.ball === 6)) return;
    const score = `${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`;
    setText(big ? `${describeBall(ball)} ${score}` : `End of over ${ball.over}. ${score}`);
  }, [ball]);
  return (
    <p className="visually-hidden" aria-live="polite">
      {text}
    </p>
  );
}
