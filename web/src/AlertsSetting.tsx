import { popsUp, type Alerts, type Level } from './alerts.ts';

const LEVELS: [Level, string][] = [
  ['off', 'Off'],
  ['wickets', 'Wickets'],
  ['overs', 'Every over'],
];

const NOTES: Record<Level, string> = {
  off: 'Get a notification, even when the app is closed.',
  wickets: 'Every wicket, with a sound. Pauses an hour after you last opened the app.',
  overs: 'The score after every over, without a sound, and every wicket with one. Pauses an hour after you last opened the app.',
};

interface Props {
  alerts: Alerts;
  signedIn: boolean;
  /** Which match this is about, for when there are more. */
  of?: string;
}

export function AlertsSetting({ alerts, signedIn, of }: Props) {
  const { state, level, busy, problem, choose } = alerts;
  if (state === 'unavailable') return null;
  const levels = popsUp() ? LEVELS.filter(([id]) => id !== 'overs') : LEVELS;
  const canChoose = state === 'ready' && (signedIn || level !== 'off');
  return (
    <section className="setting" aria-labelledby="alerts-title">
      <h3 id="alerts-title">
        {popsUp() ? 'Wickets' : 'Score'} {of && `of ${of} `}on your lock screen
      </h3>
      {canChoose && (
        <fieldset className="seg seg--words" aria-labelledby="alerts-title" aria-describedby="alerts-note" aria-busy={busy}>
          {levels.map(([id, label]) => (
            <label key={id}>
              <input type="radio" name="alerts" checked={level === id} onChange={() => void choose(id)} />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      )}
      <p className="note" id="alerts-note" role="status">
        {state === 'install'
          ? 'On an iPhone, first add this page to your Home Screen: tap Share, then Add to Home Screen.'
          : state === 'blocked'
            ? 'Notifications are blocked for this page. You can allow them in your browser’s settings.'
            : busy
              ? 'One moment.'
              : signedIn
                ? NOTES[level]
                : canChoose
                  ? 'On for now. Sign in to keep it on.'
                  : 'Sign in to turn this on.'}
      </p>
      <p className="form__error" role="alert">
        {problem}
      </p>
    </section>
  );
}
