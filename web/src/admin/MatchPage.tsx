import { useState } from 'react';
import { matchLink, watchMatch } from '../matches.ts';
import { ballSymbol, currentInnings, describeBall, oversText, situation, surname, teamById } from '../scoring.ts';
import { Scorecard } from '../Scorecard.tsx';
import { bowlNow, deleteMatch, editMatch, oneMatch, setPhase, type Details } from './api.ts';
import { inShort } from './MatchList.tsx';
import { Loading, Sure, useAction, usePolled } from './parts.tsx';
import { Scorer } from './Scorer.tsx';

/** Runs one match: starting, pausing, scoring and ending it. */
export function MatchPage({ id, admin, say }: { id: string; admin: boolean; say: (text: string) => void }) {
  const { data, error, put, reload } = usePolled(() => oneMatch(id), 2500);
  const action = useAction();
  if (!data) return <Loading error={error} retry={reload} />;

  const { settings, match, state, recent } = data;
  const { phase, demo, shown, scoring, note } = settings;
  const inn = currentInnings(state);
  const started = recent.length > 0 || state.loop > 1;
  /** Every change answers with how the match is then. */
  const act = (change: () => Promise<Details>, done?: string) =>
    action.run(async () => {
      put(await change());
      if (done) say(done);
    });

  const controls = (
    <>
      {demo ? (
        <p className="note">The demo always plays by itself and starts again when it ends. You can switch it off in the list of matches.</p>
      ) : (
        <Phases data={data} act={act} busy={action.busy} />
      )}
      <p className="form__error" role="alert">
        {action.error}
      </p>
    </>
  );
  return (
    <div className="run">
      <div>
        <a className="back" href="#admin">
          All matches
        </a>
        <h1>{match.title}</h1>
        <p className="lede">{inShort(settings)}</p>
        {started && (
          <p className="run__score">
            {teamById(match, inn.batting).short} {inn.runs}/{inn.wickets} <span>({oversText(inn.balls)})</span>
          </p>
        )}
        {started && <p>{situation(match, state)}</p>}
        {note && <p className="note">Fans read: {note}</p>}
        {error && <p className="form__error">{error.message}</p>}

        {!shown && (
          <div className="sure">
            <p>Fans cannot see this match.{admin ? '' : ' Only the admin can switch it on.'}</p>
            {admin && (
              <button className="btn btn--primary" type="button" aria-disabled={action.busy} onClick={() => void act(() => editMatch(id, { shown: true }), 'Fans can see it now')}>
                Switch it on
              </button>
            )}
          </div>
        )}
        {phase !== 'live' && controls}

        {shown && phase === 'live' && !(state.result && !settings.repeats) && (
          <section className="block" aria-label="Scoring">
            {scoring === 'manual' ? (
              <Scorer data={data} put={put} />
            ) : (
              <>
                <h2>The next ball</h2>
                <p className="note">The computer bowls. You can have the next ball at once; the match then carries on as usual.</p>
                <button className="btn" type="button" aria-disabled={action.busy} onClick={() => void act(() => bowlNow(id))}>
                  Bowl a ball now
                </button>
              </>
            )}
          </section>
        )}
        {/* While it is played, the next ball matters most. */}
        {phase === 'live' && <div className="run__controls">{controls}</div>}
      </div>
      <div>
        {recent.length > 0 && (
          <section className="block" aria-labelledby="recent-title">
            <h2 id="recent-title">Last balls</h2>
            <ol className="recent">
              {recent
                .toReversed()
                .slice(0, 8)
                .map((ball) => (
                  <li key={ball.seq}>
                    <span className="ball__no">
                      {ball.over - 1}.{ball.ball}
                    </span>
                    <strong>{ballSymbol(ball)}</strong>
                    <span>
                      {surname(ball.bowler)} to {surname(ball.batter)}. {describeBall(ball)}
                    </span>
                  </li>
                ))}
            </ol>
          </section>
        )}
        {started && <Scorecard match={match} state={state} />}
        <section className="block" aria-labelledby="more-title">
          <h2 id="more-title">This match</h2>
          <div className="row">
            <a className="btn" href={`#admin/edit/${id}`}>
              Change settings
            </a>
            {admin && (
              <a className="btn" href={`#admin/new/${id}`}>
                Copy
              </a>
            )}
            {shown && (
              <a
                className="btn"
                href={matchLink(id)}
                onClick={(event) => {
                  event.preventDefault();
                  watchMatch(id);
                }}
              >
                Open as a fan
              </a>
            )}
            {admin && !demo && <Delete id={id} title={match.title} say={say} />}
          </div>
        </section>
      </div>
    </div>
  );
}

const REASONS = ['Rain', 'Bad light', 'Drinks', 'Innings break'];

function Phases({ data: { settings, state }, act, busy }: { data: Details; act: (change: () => Promise<Details>, done?: string) => Promise<boolean>; busy: boolean }) {
  const { id, phase, repeats, shown } = settings;
  const [open, setOpen] = useState<'pause' | 'end' | null>(null);
  const [reason, setReason] = useState('');
  const go = async (next: typeof phase, done: string, note?: string) => {
    if (await act(() => setPhase(id, next, note), done)) setOpen(null);
  };
  const over = state.result !== null && !repeats;
  if (phase === 'finished') {
    return over ? (
      <p className="note">This match is over. Make a copy to play it again.</p>
    ) : (
      <div className="row">
        <button className="btn" type="button" aria-disabled={busy} onClick={() => void go('live', 'The match goes on')}>
          Carry on after all
        </button>
      </div>
    );
  }
  if (open === 'end') {
    return <Sure question="End the match here? The score stays as it is." yes="End the match" busy={busy} onYes={() => void go('finished', 'The match is ended')} onNo={() => setOpen(null)} />;
  }
  if (open === 'pause') {
    return (
      <form
        className="sure"
        onSubmit={(event) => {
          event.preventDefault();
          void go('paused', 'Play is paused', reason.trim());
        }}
      >
        <div className="field">
          <label htmlFor="reason">Why? Fans read this.</label>
          <input id="reason" className="input" maxLength={140} value={reason} onChange={({ target }) => setReason(target.value)} autoComplete="off" />
        </div>
        <div className="examples" role="group" aria-label="Usual reasons">
          {REASONS.map((text) => (
            <button key={text} className="pill" type="button" aria-pressed={reason === text} onClick={() => setReason(text)}>
              {text}
            </button>
          ))}
        </div>
        <div className="row">
          <button className="btn btn--primary" type="submit" aria-disabled={busy}>
            {phase === 'paused' ? 'Save' : 'Pause play'}
          </button>
          <button className="btn" type="button" onClick={() => setOpen(null)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }
  return (
    <div className="row">
      {phase === 'live' ? (
        <button className="btn" type="button" onClick={() => setOpen('pause')}>
          Pause
        </button>
      ) : (
        shown && (
          <button className="btn btn--primary" type="button" aria-disabled={busy} onClick={() => void go('live', phase === 'paused' ? 'Play goes on' : 'The match has started')}>
            {phase === 'paused' ? 'Carry on' : 'Start the match'}
          </button>
        )
      )}
      {phase === 'paused' && (
        <button className="btn" type="button" onClick={() => setOpen('pause')}>
          Change the reason
        </button>
      )}
      {phase !== 'upcoming' && (
        <button className="btn" type="button" onClick={() => setOpen('end')}>
          End the match
        </button>
      )}
    </div>
  );
}

function Delete({ id, title, say }: { id: string; title: string; say: (text: string) => void }) {
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useAction();
  const remove = () =>
    run(async () => {
      await deleteMatch(id);
      say(`${title} is deleted`);
      location.replace('#admin');
    });
  if (!asking) {
    return (
      <button className="btn" type="button" onClick={() => setAsking(true)}>
        Delete
      </button>
    );
  }
  return (
    <div>
      <Sure question="Delete the match with its score, chat and predictions? It also goes from the pages of the players. This cannot be undone." yes="Delete it" busy={busy} onYes={() => void remove()} onNo={() => setAsking(false)} />
      <p className="form__error" role="alert">
        {error}
      </p>
    </div>
  );
}
