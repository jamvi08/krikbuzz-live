import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { plural } from './scoring.ts';
import type { ApiError } from './session.ts';
import { canListen, useVoice } from './voice.ts';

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
  /** Adds a microphone, in browsers that can listen. Gets what was said. */
  onVoice?: (text: string) => void;
}

/** The box at the foot of the chat and of Ask. */
export function Composer({ label, max, action, busyAction, empty, submit, onVoice }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const voice = useVoice((said) => onVoice?.(said.slice(0, max)), setError);
  // Keep the last words in view when they do not all fit.
  useLayoutEffect(() => {
    if (voice.listening) input.current!.scrollLeft = input.current!.scrollWidth;
  }, [voice.listening, voice.words]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (voice.listening) return voice.toggle();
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
        {voice.listening ? 'Listening. Tap the microphone to finish.' : label}{' '}
        {text.length > max - 50 && <span className="composer__left">{plural(max - text.length, 'character')} left</span>}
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
          value={voice.listening ? voice.words : text}
          readOnly={busy || voice.listening}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'message-error' : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setError('');
          }}
        />
        {onVoice && canListen() && (
          <button className="mic" type="button" aria-label="Ask by voice" aria-pressed={voice.listening} onClick={voice.toggle}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </button>
        )}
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
