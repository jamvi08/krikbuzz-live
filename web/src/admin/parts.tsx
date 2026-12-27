import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiError } from '../session.ts';

/** Pieces that every page of the portal uses. */

/** Loads something now and then again every `ms`, while the page is looked at. */
export function usePolled<T>(load: () => Promise<T>, ms: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const turn = useRef(0);
  const latest = useRef(load);
  latest.current = load;

  /** For the answer to a change: what was asked before it is out of date. */
  const put = useCallback((next: T) => {
    turn.current++;
    setData(next);
    setError(null);
  }, []);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await latest.current();
      if (mine === turn.current) put(next);
    } catch (err) {
      if (mine === turn.current) setError(err as ApiError);
    }
  }, [put]);
  useEffect(() => {
    const look = () => void (document.visibilityState === 'visible' && reload());
    look();
    const timer = setInterval(look, ms);
    document.addEventListener('visibilitychange', look);
    return () => {
      turn.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [ms, reload]);
  return { data, error, put, reload };
}

/** Does one thing at a time and remembers what went wrong. While busy, a second tap does nothing. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const working = useRef(false);
  const run = async (action: () => Promise<unknown>) => {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setError('');
    let done = true;
    try {
      await action();
    } catch (err) {
      done = false;
      setError((err as ApiError).message);
    }
    working.current = false;
    setBusy(false);
    return done;
  };
  return { busy, error, setError, run };
}

/** On or off, at once. */
export function Switch({ on, label, busy, onChange }: { on: boolean; label: string; busy?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button className="switch" type="button" role="switch" aria-checked={on} aria-label={label} aria-disabled={busy} onClick={() => !busy && onChange(!on)}>
      <span className="switch__word" aria-hidden="true">
        {on ? 'On' : 'Off'}
      </span>
      <span className="switch__track" aria-hidden="true" />
    </button>
  );
}

/** Asks before something that fans will notice or that cannot be undone. */
export function Sure({ question, yes, busy, onYes, onNo }: { question: string; yes: string; busy?: boolean; onYes: () => void; onNo: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current!.focus(), []);
  return (
    <div className="sure" ref={box} tabIndex={-1} role="group" aria-label={question}>
      <p>{question}</p>
      <div className="row">
        <button className="btn btn--primary" type="button" aria-disabled={busy} onClick={onYes}>
          {yes}
        </button>
        <button className="btn" type="button" onClick={onNo}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** One of a few choices, all in view. */
export function Choice<T extends string>({ name, label, value, options, onChange, hint }: {
  name: string;
  label: string;
  value: T;
  options: readonly (readonly [value: T, label: string])[];
  onChange: (value: T) => void;
  hint?: string;
}) {
  return (
    <div className="field">
      <fieldset className={options.length > 4 ? 'seg seg--words seg--many' : 'seg seg--words'}>
        <legend>{label}</legend>
        {options.map(([id, text]) => (
          <label key={id}>
            <input type="radio" name={name} checked={value === id} onChange={() => onChange(id)} />
            <span>{text}</span>
          </label>
        ))}
      </fieldset>
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function Loading({ error, retry }: { error: ApiError | null; retry: () => void }) {
  if (!error) return <div className="skel skel--row" role="status" aria-label="Loading" />;
  return (
    <section className="notice" role="alert">
      <h2>That did not load</h2>
      <p>{error.message}</p>
      <button className="btn" type="button" onClick={retry}>
        Try again
      </button>
    </section>
  );
}
