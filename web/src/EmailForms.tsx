import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { confirmEmail, forgotPassword, resetPassword, sendCode, type ApiError, type User } from './session.ts';

/** The two things that go by email: showing that an address is yours, and a forgotten password. */

interface Wrong {
  text: string;
  field?: string;
}

/** Runs one thing at a time and remembers what went wrong. While busy, a second tap does nothing. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Wrong | null>(null);
  const run = async (action: () => Promise<void>, field?: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError({ text: (err as ApiError).message, field });
    }
    setBusy(false);
  };
  return { busy, error, setError, run };
}

const invalid = (error: Wrong | null, field: string) =>
  error?.field === field ? { 'aria-invalid': true, 'aria-describedby': 'form-error' } : {};

/** `one-time-code` lets the phone offer the code by itself. */
function CodeField({ error }: { error: Wrong | null }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current!.focus(), []);
  return (
    <div className="field">
      <label htmlFor="code">Code</label>
      <input ref={input} id="code" name="code" className="input input--code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={9} {...invalid(error, 'code')} />
      <small>Six digits. It works for 10 minutes.</small>
    </div>
  );
}

function Submit({ error, busy, children }: { error: Wrong | null; busy: boolean; children: ReactNode }) {
  return (
    <div>
      <p className="form__error" id="form-error" role="alert">
        {error?.text}
      </p>
      <button className="btn btn--primary" type="submit" aria-disabled={busy}>
        {children}
      </button>
    </div>
  );
}

const valueOf = (event: FormEvent, name: string) => String(new FormData(event.target as HTMLFormElement).get(name) ?? '');
const isCode = (code: string) => /^\d{6}$/.test(code.replace(/\s/g, ''));
const NO_CODE = { text: 'Enter the six digits from the email.', field: 'code' };

/** Asks for a code once more, and says that it is on its way. */
function Again({ send }: { send: () => Promise<unknown> }) {
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState(false);
  const again = () => {
    setSent(false);
    void run(async () => {
      await send();
      setSent(true);
    });
  };
  return (
    <div className="again">
      <button className="linklike" type="button" onClick={again} aria-disabled={busy}>
        Send a new code
      </button>
      <p role="status">{error?.text ?? (sent ? 'A new code is on its way.' : '')}</p>
    </div>
  );
}

/** `sent`: a code is already on its way, because they have just signed up. */
export function ConfirmEmail({ user, sent, onDone }: { user: User; sent: boolean; onDone: (confirmed: boolean) => void }) {
  const [waiting, setWaiting] = useState(sent);
  const { busy, error, setError, run } = useAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!waiting) return void run(async () => { await sendCode(); setWaiting(true); });
    const code = valueOf(event, 'code');
    if (!isCode(code)) return setError(NO_CODE);
    void run(async () => { await confirmEmail(code); onDone(true); }, 'code');
  };
  return (
    <section aria-labelledby="account-title">
      <h1 id="account-title">{waiting ? 'Check your email' : 'Confirm your email'}</h1>
      <p className="lede">
        {waiting ? 'We sent a code to ' : 'We will send a code to '}
        <strong>{user.email}</strong>.{waiting && ' If you cannot find it, look in the spam folder.'}
      </p>
      <form className="form" onSubmit={submit} noValidate aria-busy={busy}>
        {waiting && <CodeField error={error} />}
        <Submit error={error} busy={busy}>
          {waiting ? 'Confirm' : 'Send the code'}
        </Submit>
      </form>
      {waiting && <Again send={sendCode} />}
      <p className="alt">
        <button className="linklike" type="button" onClick={() => onDone(false)}>
          Do this later
        </button>
      </p>
    </section>
  );
}

export function ForgotPassword({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [email, setEmail] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const { busy, error, setError, run } = useAction();

  const ask = (event: FormEvent) => {
    event.preventDefault();
    const input = (event.target as HTMLFormElement).querySelector('input')!;
    if (!input.checkValidity()) return setError({ text: 'Enter a valid email address.', field: 'email' });
    void run(async () => { await forgotPassword(input.value); setEmail(input.value); }, 'email');
  };
  const change = (event: FormEvent) => {
    event.preventDefault();
    const [code, password] = [valueOf(event, 'code'), valueOf(event, 'password')];
    if (!isCode(code)) return setError(NO_CODE);
    if (password.length < 6) return setError({ text: 'Use at least 6 characters for the password.', field: 'password' });
    void run(async () => onSignedIn(await resetPassword(email!, code, password)), 'code');
  };

  if (email === null) {
    return (
      <section aria-labelledby="account-title">
        <h1 id="account-title">Forgot your password?</h1>
        <p className="lede">Enter your email address, and we will send you a code to choose a new one.</p>
        <form className="form" key="ask" onSubmit={ask} noValidate aria-busy={busy}>
          <div className="field">
            <label htmlFor="email">Email address</label>
            <input id="email" name="email" className="input" type="email" required autoComplete="email" autoCapitalize="none" spellCheck={false} {...invalid(error, 'email')} />
          </div>
          <Submit error={error} busy={busy}>
            Send the code
          </Submit>
        </form>
        <p className="alt">
          <a href="#account">Back to sign in</a>
        </p>
      </section>
    );
  }
  return (
    <section aria-labelledby="account-title">
      <h1 id="account-title">Choose a new password</h1>
      <p className="lede">
        If <strong>{email}</strong> has an account, a code is on its way there. If you cannot find it, look in the spam folder.
      </p>
      <form className="form" key="change" onSubmit={change} noValidate aria-busy={busy}>
        {/* So that the phone saves the new password for the right account. */}
        <input type="email" name="email" value={email} autoComplete="username" readOnly hidden />
        <CodeField error={error} />
        <div className="field">
          <label htmlFor="password">New password</label>
          <input id="password" name="password" className="input" type={show ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" spellCheck={false} maxLength={72} {...invalid(error, 'password')} />
          <small>At least 6 characters. Everyone else who is signed in to this account is signed out.</small>
          <label className="check">
            <input type="checkbox" checked={show} onChange={(event) => setShow(event.target.checked)} />
            Show password
          </label>
        </div>
        <Submit error={error} busy={busy}>
          Change password
        </Submit>
      </form>
      <Again send={() => forgotPassword(email)} />
      <p className="alt">
        <button className="linklike" type="button" onClick={() => { setError(null); setEmail(null); }}>
          Use another email address
        </button>
      </p>
    </section>
  );
}
