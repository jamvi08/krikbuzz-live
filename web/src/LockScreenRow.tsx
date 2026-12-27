import type { LockScreen } from './lockscreen.ts';

export function LockScreenRow({ lockScreen: { supported, on, problem, toggle } }: { lockScreen: LockScreen }) {
  if (!supported) return null;
  return (
    <section className="setting" aria-labelledby="lock-title">
      <div className="setting__row">
        <h2 id="lock-title">Lock screen score</h2>
        <button className="btn" type="button" onClick={toggle} aria-describedby="lock-note">
          {on ? 'Turn off' : 'Turn on'}
        </button>
      </div>
      <p className="note" id="lock-note" role="status">
        {on
          ? 'On. Lock your phone to see the score. Pausing it there stops it.'
          : 'Keeps the live score on your lock screen, where music shows. Other music stops while it is on.'}
      </p>
      <p className="form__error" role="alert">
        {problem}
      </p>
    </section>
  );
}
