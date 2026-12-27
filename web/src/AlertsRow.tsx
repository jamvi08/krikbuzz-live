import type { Alerts } from './alerts.ts';

const NOTES = {
  install: 'On an iPhone, first add this page to your Home Screen: tap Share, then Add to Home Screen.',
  blocked: 'Notifications are blocked for this page. You can allow them in your browser’s settings.',
  off: 'Get a notification when a wicket falls, even when the app is closed.',
  on: 'On. They pause an hour after you last opened the app.',
};

export function AlertsRow({ alerts, signedIn }: { alerts: Alerts; signedIn: boolean }) {
  const { state, busy, problem, toggle } = alerts;
  if (state === 'unavailable') return null;
  return (
    <section className="setting" aria-labelledby="alerts-title">
      <div className="setting__row">
        <h2 id="alerts-title">Wicket alerts</h2>
        {state === 'off' && !signedIn ? (
          <a className="btn" href="#account">
            Sign in
          </a>
        ) : (
          (state === 'off' || state === 'on') && (
            <button className="btn" type="button" onClick={() => void toggle()} aria-disabled={busy} aria-describedby="alerts-note">
              {state === 'on' ? (busy ? 'Turning off' : 'Turn off') : busy ? 'Turning on' : 'Turn on'}
            </button>
          )
        )}
      </div>
      <p className="note" id="alerts-note" role="status">
        {state === 'on' && !signedIn ? 'On for now. Sign in to keep them on.' : NOTES[state]}
      </p>
      <p className="form__error" role="alert">
        {problem}
      </p>
    </section>
  );
}
