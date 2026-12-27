import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { AccountScreen } from './AccountScreen.tsx';
import { useAlerts } from './alerts.ts';
import { AlertsSetting } from './AlertsSetting.tsx';
import { AskScreen } from './AskScreen.tsx';
import { ChatScreen } from './ChatScreen.tsx';
import { CommentarySetting } from './CommentarySetting.tsx';
import { sit } from './crowd.ts';
import { useNewVersion } from './fresh.ts';
import { useFives } from './fives.ts';
import { AppSheet } from './GetApp.tsx';
import { useInstall } from './install.ts';
import type { LiveView } from './live.ts';
import { Gone, LiveScreen } from './LiveScreen.tsx';
import { fallBack, firstChoice, PHASES, refreshMatches, useMatches, useWatched, watchMatch } from './matches.ts';
import { MatchesScreen } from './MatchesScreen.tsx';
import { useMoment } from './Moment.tsx';
import { pointsNow } from './MyFive.tsx';
import { PlayerScreen, TeamScreen } from './PlayerScreen.tsx';
import { usePicks } from './predictions.ts';
import { PredictScreen, type Game } from './PredictScreen.tsx';
import { useQuestions } from './questions.ts';
import { useSavedMatch } from './saved.ts';
import { currentInnings, oversText, teamById } from './scoring.ts';
import { checkSession, useAccount, type User } from './session.ts';
import { SoundButton } from './SoundButton.tsx';
import { NEUTRAL, useTeam } from './team.ts';
import { TeamPicker, TeamRow } from './TeamPicker.tsx';
import type { MatchSummary } from './types.ts';
import { useLiveMatch } from './useLiveMatch.ts';

/** Only the people who run the matches need it, so only they load it. */
const Admin = lazy(() =>
  import('./admin/Admin.tsx').catch(() => ({
    default: () => (
      <section className="notice" role="alert">
        <h1>The admin portal did not load</h1>
        <p>There may be a newer version of the app, or no connection.</p>
        <button className="btn" type="button" onClick={() => location.reload()}>
          Load again
        </button>
      </section>
    ),
  })),
);

const TABS = [
  ['live', 'Live'],
  ['predict', 'Predict'],
  ['chat', 'Chat'],
  ['ask', 'Ask'],
] as const;
type Tab = (typeof TABS)[number][0];
const OWN = ['account', 'signup', 'confirm', 'forgot', 'admin'] as const;
/** With an id behind them: #player/ishaan-velkar. */
const PAGES = ['player', 'team'] as const;
type Screen = Tab | (typeof OWN)[number] | (typeof PAGES)[number] | 'matches';

const SCREENS: Screen[] = [...TABS.map(([id]) => id), 'matches', ...PAGES, ...OWN];
const isPage = (screen: Screen) => PAGES.some((id) => id === screen);
const isOwn = (screen: Screen) => OWN.some((id) => id === screen);
const isTab = (screen: Screen): screen is Tab => TABS.some(([id]) => id === screen);

/** How far down each address was when they left it. */
const leftAt = new Map<string, number>();

/** The open screen lives in the address (#chat), so Back, reload and shared links all work. */
function useScreen(): { screen: Screen; id: string; game: Game } {
  const follow = (changed: () => void) => {
    const moved = (event: HashChangeEvent) => {
      if (event.oldURL) leftAt.set(event.oldURL, window.scrollY);
      changed();
    };
    window.addEventListener('hashchange', moved);
    return () => window.removeEventListener('hashchange', moved);
  };
  // The portal has pages of its own: #admin/new.
  const screen = useSyncExternalStore(follow, () => SCREENS.find((id) => `#${id}` === location.hash.split('/')[0]) ?? 'live');
  const id = useSyncExternalStore(follow, () => (isPage(screen) ? (location.hash.split('/')[1] ?? '') : ''));
  const game = useSyncExternalStore(follow, (): Game => (location.hash === '#predict/five' ? 'five' : 'over'));
  useEffect(() => {
    // We leave a note in the history, so if there is one, they came back to where they were.
    const back = (history.state as { seen?: boolean } | null)?.seen;
    if (!back) history.replaceState({ seen: true }, '');
    if (screen !== 'chat' && screen !== 'ask') window.scrollTo(0, (back && leftAt.get(location.href)) || 0); // these open at their end
  }, [screen, id, game]);
  return { screen, id, game };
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
  const { screen, id: page, game } = useScreen();
  const { id, asked } = useWatched();
  const { list, failed } = useMatches(screen === 'matches');
  const listed = !list || list.some((match) => match.id === id);
  // They only opened the app, and the match from last time is not there any more.
  const instead = !listed && !asked ? firstChoice(list) : undefined;
  useEffect(() => {
    if (instead) fallBack(instead);
  }, [instead]);
  // Nothing of one match may end up in the next, so each gets an app of its own.
  return <MatchApp key={id} matchId={id} screen={screen} page={page} game={game} matches={list} failed={failed} gone={!listed} />;
}

/** The first one is there when the page opens. The others come after a tap, and take the focus. */
let opened = false;

interface Props {
  matchId: string;
  screen: Screen;
  /** Which player or team, on their pages. */
  page: string;
  /** Which of the two, on the Predict screen. */
  game: Game;
  matches: MatchSummary[] | null;
  /** The list could not be loaded. */
  failed: boolean;
  /** This match is not in the list. */
  gone: boolean;
}

function MatchApp({ matchId, screen, page, game, matches, failed, gone }: Props) {
  const { view, retry, hear } = useLiveMatch(matchId);
  const main = useRef<HTMLElement>(null);
  const { user } = useAccount();
  const offline = useOffline();
  const newer = useNewVersion();
  const saved = useSavedMatch(matchId, view);
  const match = view.match ?? saved?.match;
  const alerts = useAlerts(view.match?.id, user);
  const [notice, say] = useNotice();
  const { team, choose } = useTeam(match);
  const [choosing, setChoosing] = useState(false);
  const install = useInstall();
  const moment = useMoment(view, team);
  useEffect(() => sit(() => {}), []); // the stadium can be heard in every tab
  useScoreInTitle(view);
  useEffect(() => void checkSession(), []);
  useEffect(() => {
    // The service worker says that an alert was tapped, and of which match.
    const show = ({ data }: MessageEvent<{ watch?: string }>) => (data.watch ? watchMatch(data.watch) : void (location.hash = '#live'));
    navigator.serviceWorker?.addEventListener('message', show);
    return () => navigator.serviceWorker?.removeEventListener('message', show);
  }, []);
  useEffect(() => setChoosing(false), [screen]); // Back closes the picker too
  useEffect(() => {
    if (opened) main.current!.focus({ preventScroll: true });
    opened = true;
  }, []);
  // The match started, ended or was taken off, or we cannot reach it: the list may know more.
  const phase = view.play?.phase;
  const lost = view.failures === 1;
  const before = useRef(phase);
  useEffect(() => {
    const news = lost || (before.current && before.current !== phase);
    before.current = phase;
    if (!news) return;
    // Not every phone at the same moment.
    const timer = setTimeout(() => void refreshMatches(), Math.random() * 3000);
    return () => clearTimeout(timer);
  }, [phase, lost]);
  const off = phase === 'off' || (gone && !view.play);
  const many = matches !== null && matches.length > 1;
  const picks = usePicks(view.match, view.state, user, screen === 'predict' && game === 'over', say);
  const fives = useFives(view.match, view.state, view.play, view.balls[0], user, screen === 'predict' && game === 'five');
  const five = pointsNow(fives, view.state, view.play);
  const { questions, ask } = useQuestions(view.match?.id, user);

  // After signing in, go back to the tab they came from.
  const lastTab = useRef('live');
  useEffect(() => {
    if (isTab(screen) || screen === 'admin') lastTab.current = screen === 'predict' && game === 'five' ? 'predict/five' : screen;
  }, [screen, game]);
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

  const [first, second] = match?.teams ?? [];
  const versus = first && second && `${first.short} v ${second.short}`;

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
    <div className="app" data-screen={screen} data-many={(many && isTab(screen)) || undefined}>
      <a className="skip" href="#main" onClick={skip}>
        Skip to the {screen === 'live' ? 'score' : 'content'}
      </a>
      <header className="bar">
        <a className="wordmark" href="#live">
          Krikbuzz Live
        </a>
        <nav className="tabs" aria-label="Match">
          {TABS.map(([id, label]) => (
            <a key={id} href={id === 'predict' && five !== null ? '#predict/five' : `#${id}`} aria-current={id === screen ? 'page' : undefined}>
              {label}
              {id === 'predict' && five !== null && (
                <span className="tabs__five">
                  {Math.round(five)}
                  <span className="visually-hidden"> points for your five</span>
                </span>
              )}
            </a>
          ))}
        </nav>
        {/* On the Live screen it is on the scoreboard. */}
        {(screen !== 'live' || off || (view.play ?? saved?.play)?.phase === 'upcoming') && <SoundButton />}
        <Status view={view} offline={offline} off={off} />
        <a className="bar__link" href="#account" aria-current={isOwn(screen) ? 'page' : undefined}>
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
      {many && isTab(screen) && (
        <a className="which" href="#matches">
          <strong>{versus ?? 'This match'}</strong>
          <span>{matches.length} matches</span>
        </a>
      )}
      <main id="main" ref={main} tabIndex={-1}>
        {screen === 'matches' ? (
          <MatchesScreen matches={matches} failed={failed} retry={() => void refreshMatches()} watching={matchId} onWatch={watchMatch} />
        ) : screen === 'player' ? (
          <PlayerScreen key={page} id={page} view={view} />
        ) : screen === 'team' ? (
          <TeamScreen key={page} id={page} />
        ) : screen === 'admin' ? (
          <Suspense fallback={<div className="skel skel--row" />}>
            <Admin user={user} say={say} />
          </Suspense>
        ) : off && isTab(screen) ? (
          <Gone others={matches !== null && matches.length > 0} />
        ) : screen === 'live' ? (
          <LiveScreen view={view} retry={retry} saved={saved} offline={offline} moment={moment} gains={fives.gains} />
        ) : screen === 'predict' ? (
          <PredictScreen view={view} retry={retry} user={user} picks={picks} fives={fives} game={game} />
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
                  <AlertsSetting alerts={alerts} signedIn={user !== null} of={many ? versus : undefined} />
                </>
              )
            }
          />
        )}
      </main>
      {match && (choosing || (screen === 'live' && view.match && !off && team === null)) && (
        <TeamPicker match={match} team={team} later={choosing ? undefined : user ? 'Account' : 'Sign in'} onPick={pick} />
      )}
      {/* After the question about the team, never on top of it. */}
      {install.ask && screen === 'live' && view.match && !off && team !== null && !choosing && <AppSheet />}
    </div>
  );
}

function useScoreInTitle({ match, state, play }: LiveView) {
  useEffect(() => {
    if (!match || !state) return;
    const inn = currentInnings(state);
    if (play?.phase === 'upcoming') return void (document.title = `${match.teams[0].short} v ${match.teams[1].short} Krikbuzz Live`);
    document.title = `${teamById(match, inn.batting).short} ${inn.runs}/${inn.wickets} (${oversText(inn.balls)}) Krikbuzz Live`;
  }, [match, state, play]);
}

const STATUS = { connecting: 'Connecting', reconnecting: 'Reconnecting' };

function Status({ view: { status, play }, offline, off }: { view: LiveView; offline: boolean; off: boolean }) {
  const phase = off ? 'off' : (play?.phase ?? 'live');
  return (
    <p className="status" role="status" data-waiting={status === 'live' && phase === 'live' ? undefined : ''}>
      <span className="status__dot" aria-hidden="true" />
      {status === 'live' || off ? PHASES[phase] : offline ? 'Offline' : STATUS[status]}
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
