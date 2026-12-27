import { useCrowd, wake } from './crowd.ts';

/**
 * The speaker: on the scoreboard, and in the top bar of the screens without one, because the sound goes
 * on there too. `ask`: until the browser allows sound, a button that nobody can miss asks for the click
 * it is waiting for.
 */
export function SoundButton({ ask = false }: { ask?: boolean }) {
  const { sound, toggle } = useCrowd();
  const on = sound === 'on';
  return (
    <>
      <button className="sound" type="button" data-on={on || undefined} aria-label={on ? 'Turn stadium sound off' : 'Turn stadium sound on'} onClick={toggle}>
        <Speaker on={on} />
      </button>
      {ask && sound === 'waiting' && (
        <button className="sound-ask" type="button" onClick={wake}>
          <Speaker on />
          <span className="sound-ask__tap">Tap for stadium sound</span>
          <span className="sound-ask__click">Click for stadium sound</span>
        </button>
      )}
    </>
  );
}

const Speaker = ({ on }: { on: boolean }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />
    <path d={on ? 'M15.5 9.2a4 4 0 0 1 0 5.6M18.3 6.6a7.6 7.6 0 0 1 0 10.8' : 'M16 9.5l5 5M21 9.5l-5 5'} />
  </svg>
);
