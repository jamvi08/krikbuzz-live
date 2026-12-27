import type { Alerts, Level } from './alerts.ts';

const LEVELS: [Level, string][] = [
  ['off', 'Off'],
  ['wickets', 'Wickets'],
  ['overs', 'Every over'],
];

const NOTES: Record<Level, string> = {
  off: 'Get the match as a notification, even when the app is closed.',
  wickets: 'Every wicket, with a sound. Pauses an hour after you last opened the app.',
  overs: 'The score after every over, without a sound, and every wicket with one. Pauses an hour after you last opened the app.',
};

export function AlertsSetting({ alerts, signedIn }: { alerts: Alerts; signedIn: boolean }) {
  const { state, level, busy, problem, choose } = alerts;
  if (state === 'unavailable') return null;
  const canChoose = state === 'ready' && (signedIn || level !== 'off');
  return (
    <section className="setting" aria-labelledby="alerts-title">
      <div className="setting__row">
        <h2 id="alerts-title">Score on your lock screen</h2>
        {state === 'ready' && !canChoose && (
          <a className="btn" href="#account">
            Sign in
          </a>
        )}
      </div>
      {canChoose && (
        <fieldset className="seg seg--words" aria-labelledby="alerts-title" aria-describedby="alerts-note" aria-busy={busy}>
          {LEVELS.map(([id, label]) => (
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
              : canChoose && !signedIn
                ? 'On for now. Sign in to keep it on.'
                : NOTES[level]}
      </p>
      <p className="form__error" role="alert">
        {problem}
      </p>
    </section>
  );
}
