import { useRef, useState, type FormEvent } from 'react';
import { plural } from './scoring.ts';
import type { ApiError } from './session.ts';

export const toBottom = () => window.scrollTo(0, document.documentElement.scrollHeight);

interface Props {
  label: string;
  max: number;
  action: string;
  /** What the button says while it is being sent. */
  busyAction: string;
  /** What to say when there is no text. */
  empty: string;
  /** If this fails, the text stays in the box with the reason below it. */
  submit: (text: string) => Promise<void>;
}

/** The box at the foot of the chat and of Ask. */
export function Composer({ label, max, action, busyAction, empty, submit }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    input.current!.focus(); // also after a tap on the button, so the keyboard stays open
    if (!text.trim()) return setError(empty);
    setBusy(true);
    setError('');
    try {
      await submit(text);
      setText('');
    } catch (err) {
      setError((err as ApiError).message);
    }
    setBusy(false);
  };

  return (
    <form onSubmit={send} noValidate aria-busy={busy}>
      <label htmlFor="message">
        {label} {text.length > max - 50 && <span className="composer__left">{plural(max - text.length, 'character')} left</span>}
      </label>
      <div className="composer__row">
        <input
          ref={input}
          className="input"
          id="message"
          type="text"
          autoComplete="off"
          enterKeyHint="send"
          maxLength={max}
          value={text}
          readOnly={busy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'message-error' : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setError('');
          }}
        />
        <button className="btn btn--primary" type="submit" aria-disabled={busy}>
          {busy ? busyAction : action}
        </button>
      </div>
      <p className="form__error" id="message-error" role="alert">
        {error}
      </p>
    </form>
  );
}
