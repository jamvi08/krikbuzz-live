import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import type { LiveView } from './live.ts';
import { LiveScreen } from './LiveScreen.tsx';
import { currentInnings, oversText, teamById } from './scoring.ts';
import { useLiveMatch } from './useLiveMatch.ts';

const TABS = [
  ['live', 'Live'],
  ['predict', 'Predict'],
  ['chat', 'Chat'],
  ['ask', 'Ask'],
] as const;
type Screen = (typeof TABS)[number][0];

/** The open tab lives in the address (#chat), so Back, reload and shared links all work. */
function useScreen(): Screen {
  const screen = useSyncExternalStore(
    (changed) => {
      window.addEventListener('hashchange', changed);
      return () => window.removeEventListener('hashchange', changed);
    },
    () => TABS.find(([id]) => `#${id}` === location.hash)?.[0] ?? 'live',
  );
  useEffect(() => {
    // The braces matter: newer browsers return a promise here, and React would try to call it.
    window.scrollTo(0, 0);
  }, [screen]);
  return screen;
}

export function App() {
  const { view, retry } = useLiveMatch('demo');
  const screen = useScreen();
  const main = useRef<HTMLElement>(null);
  useScoreInTitle(view);

  const skip = (event: MouseEvent) => {
    event.preventDefault(); // the address belongs to the tabs
    main.current!.focus();
  };

  return (
    <div className="app">
      <a className="skip" href="#main" onClick={skip}>
        Skip to the {screen === 'live' ? 'score' : 'content'}
      </a>
      <header className="bar">
        <a className="wordmark" href="#live">
          Krikbuzz Live
        </a>
        <nav className="tabs" aria-label="Match">
          {TABS.map(([id, label]) => (
            <a key={id} href={`#${id}`} aria-current={id === screen ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
        <Status view={view} />
      </header>
      <main id="main" ref={main} tabIndex={-1}>
        {screen === 'live' ? <LiveScreen view={view} retry={retry} /> : <NotOpenYet screen={screen} />}
      </main>
    </div>
  );
}

function useScoreInTitle({ match, state }: LiveView) {
  useEffect(() => {
    if (!match || !state) return;
    const inn = currentInnings(state);
    document.title = `${teamById(match, inn.batting).short} ${inn.runs}/${inn.wickets} (${oversText(inn.balls)}) Krikbuzz Live`;
  }, [match, state]);
}

const STATUS = { live: 'Live', connecting: 'Connecting', reconnecting: 'Reconnecting' };

function Status({ view: { status, caughtUp } }: { view: LiveView }) {
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!caughtUp) return;
    setNotice(`Caught up on ${caughtUp.count} missed ${caughtUp.count === 1 ? 'ball' : 'balls'}`);
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [caughtUp]);
  return (
    <>
      <p className="status" role="status" data-waiting={status === 'live' ? undefined : ''}>
        <span className="status__dot" aria-hidden="true" />
        {STATUS[status]}
      </p>
      <p className="caught" role="status">
        {status === 'live' && notice}
      </p>
    </>
  );
}

const NOT_OPEN = {
  predict: ['Predict the next over', 'Guess how many runs the next over brings and climb the leaderboard.'],
  chat: ['Fan chat', 'Talk about the match with everyone who is watching.'],
  ask: ['Ask the match', 'Ask about this match and get an answer from its scorecard.'],
};

/** Stands in for a tab until its feature is built. */
function NotOpenYet({ screen }: { screen: keyof typeof NOT_OPEN }) {
  const [title, text] = NOT_OPEN[screen];
  return (
    <section className="notice">
      <h1>{title}</h1>
      <p>{text} This tab opens soon.</p>
    </section>
  );
}
