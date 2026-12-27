import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { AccountScreen } from './AccountScreen.tsx';
import { useAlerts } from './alerts.ts';
import { AlertsSetting } from './AlertsSetting.tsx';
import { AskScreen } from './AskScreen.tsx';
import { ChatScreen } from './ChatScreen.tsx';
import { CommentarySetting } from './CommentarySetting.tsx';
import { useNewVersion } from './fresh.ts';
import type { LiveView } from './live.ts';
import { LiveScreen } from './LiveScreen.tsx';
import { usePicks } from './predictions.ts';
import { PredictScreen } from './PredictScreen.tsx';
import { useQuestions } from './questions.ts';
import { useSavedMatch } from './saved.ts';
import { currentInnings, oversText, teamById } from './scoring.ts';
import { checkSession, useAccount, type User } from './session.ts';
import { NEUTRAL, useTeam } from './team.ts';
import { TeamPicker, TeamRow } from './TeamPicker.tsx';
import { useLiveMatch } from './useLiveMatch.ts';

const TABS = [
  ['live', 'Live'],
  ['predict', 'Predict'],
  ['chat', 'Chat'],
  ['ask', 'Ask'],
] as const;
type Tab = (typeof TABS)[number][0];
type Screen = Tab | 'account' | 'signup' | 'confirm' | 'forgot';

const SCREENS: Screen[] = [...TABS.map(([id]) => id), 'account', 'signup', 'confirm', 'forgot'];
const isTab = (screen: Screen): screen is Tab => TABS.some(([id]) => id === screen);

/** The open screen lives in the address (#chat), so Back, reload and shared links all work. */
function useScreen(): Screen {
  const screen = useSyncExternalStore(
    (changed) => {
      window.addEventListener('hashchange', changed);
      return () => window.removeEventListener('hashchange', changed);
    },
    () => SCREENS.find((id) => `#${id}` === location.hash) ?? 'live',
  );
  useEffect(() => {
    if (screen !== 'chat' && screen !== 'ask') window.scrollTo(0, 0); // these open at their end
  }, [screen]);
  return screen;
}

/** True when the phone itself says that it has no network. */
const useOffline = () =>
  useSyncExternalStore(
    (changed) => {
      window.addEventListener('online', changed);
      window.addEventListener('offline', changed);
      return () => {
        window.removeEventListener('online', changed);
        window.removeEventListener('offline', changed);
      };
    },
    () => !navigator.onLine,
  );

export function App() {
  const { view, retry, hear } = useLiveMatch('demo');
  const screen = useScreen();
  const main = useRef<HTMLElement>(null);
  const { user } = useAccount();
  const offline = useOffline();
  const newer = useNewVersion();
  const saved = useSavedMatch(view);
  const alerts = useAlerts(view.match?.id, user);
  const [notice, say] = useNotice();
  const { team, choose } = useTeam();
  const [choosing, setChoosing] = useState(false);
  useScoreInTitle(view);
  useEffect(() => void checkSession(), []);
  useEffect(() => {
    // The service worker says that a wicket alert was tapped.
    const show = () => void (location.hash = '#live');
    navigator.serviceWorker?.addEventListener('message', show);
    return () => navigator.serviceWorker?.removeEventListener('message', show);
  }, []);
  useEffect(() => setChoosing(false), [screen]); // Back closes the picker too
  const match = view.match ?? saved?.match;
  const picks = usePicks(view.match, view.state, user, screen === 'predict', say);
  const { questions, ask } = useQuestions(view.match?.id, user);

  // After signing in, go back to the tab they came from.
  const lastTab = useRef<Tab>('live');
  useEffect(() => {
    if (isTab(screen)) lastTab.current = screen;
  }, [screen]);
  const [codeSent, setCodeSent] = useState(false);
  const signedIn = ({ name }: User, code = false) => {
    say(`Signed in as ${name}`);
    setCodeSent(code);
    location.replace(`#${code ? 'confirm' : lastTab.current}`); // so that Back does not return to the form
    main.current!.focus();
  };
  const confirmed = (done: boolean) => {
    if (done) say('Your email is confirmed');
    location.replace(`#${lastTab.current}`);
    main.current!.focus();
  };

  const { caughtUp } = view;
  useEffect(() => {
    if (caughtUp) say(`Caught up on ${caughtUp.count} missed ${caughtUp.count === 1 ? 'ball' : 'balls'}`);
  }, [caughtUp, say]);

  const pick = (id: string | null) => {
    setChoosing(false);
    if (id === null && team !== null) return; // they looked and kept their team
    choose(id ?? NEUTRAL);
    const name = match?.teams.find((t) => t.id === id)?.name;
    if (name) say(`You are with ${name}`);
  };

  const skip = (event: MouseEvent) => {
    event.preventDefault(); // the address belongs to the tabs
    main.current!.focus();
  };

  return (
    <div className="app" data-screen={screen}>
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
        <Status status={view.status} offline={offline} />
        <a className="bar__link" href="#account" aria-current={isTab(screen) ? undefined : 'page'}>
          {user ? 'Account' : 'Sign in'}
        </a>
        <p className="notice-strip" role="status">
          {notice}
        </p>
      </header>
      <div className="update" role="status">
        {newer && (
          <>
            <p>There is a new version.</p>
            <button className="btn" type="button" onClick={() => location.reload()}>
              Update
            </button>
          </>
        )}
      </div>
      <main id="main" ref={main} tabIndex={-1}>
        {screen === 'live' ? (
          <LiveScreen view={view} retry={retry} saved={saved} offline={offline} team={team} />
        ) : screen === 'predict' ? (
          <PredictScreen view={view} retry={retry} user={user} picks={picks} />
        ) : screen === 'chat' ? (
          <ChatScreen view={view} retry={retry} user={user} onSent={hear} />
        ) : screen === 'ask' ? (
          <AskScreen view={view} retry={retry} user={user} questions={questions} ask={ask} />
        ) : (
          <AccountScreen
            mode={screen}
            onSignedIn={signedIn}
            onConfirmed={confirmed}
            codeSent={codeSent}
            onSignedOut={() => main.current!.focus()}
            settings={
              match && (
                <>
                  <TeamRow match={match} team={team} onChange={() => setChoosing(true)} />
                  <CommentarySetting />
                  <AlertsSetting alerts={alerts} signedIn={user !== null} />
                </>
              )
            }
          />
        )}
      </main>
      {match && (choosing || (screen === 'live' && view.match && team === null)) && (
        <TeamPicker match={match} team={team} later={choosing ? undefined : user ? 'Account' : 'Sign in'} onPick={pick} />
      )}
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

function Status({ status, offline }: { status: LiveView['status']; offline: boolean }) {
  return (
    <p className="status" role="status" data-waiting={status === 'live' ? undefined : ''}>
      <span className="status__dot" aria-hidden="true" />
      {status !== 'live' && offline ? 'Offline' : STATUS[status]}
    </p>
  );
}

/** One short message under the bar that goes away by itself. */
function useNotice() {
  const [text, setText] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = useCallback((message: string) => {
    clearTimeout(timer.current);
    setText(message);
    timer.current = setTimeout(() => setText(''), 5000);
  }, []);
  return [text, say] as const;
}
