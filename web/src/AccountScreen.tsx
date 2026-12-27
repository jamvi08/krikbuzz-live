import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ContactLink } from './Contact.tsx';
import { ConfirmEmail, ForgotPassword } from './EmailForms.tsx';
import { AppLinks } from './GetApp.tsx';
import { installed } from './install.ts';
import { waitingQuestion } from './questions.ts';
import { ApiError, signIn, signOut, signUp, useAccount, type User } from './session.ts';

interface Props {
  mode: 'account' | 'signup' | 'confirm' | 'forgot';
  /** `codeSent`: they are new, and have an email from us. */
  onSignedIn: (user: User, codeSent?: boolean) => void;
  /** The code screen is done: the email is confirmed, or they want to do it later. */
  onConfirmed: (confirmed: boolean) => void;
  codeSent: boolean;
  onSignedOut: () => void;
  /** This phone's own choices, which also work without an account. */
  settings?: ReactNode;
}

export function AccountScreen({ mode, onSignedIn, onConfirmed, codeSent, onSignedOut, settings }: Props) {
  const { user, expired } = useAccount();
  const joining = mode === 'signup';
  if (mode === 'forgot' || (mode === 'confirm' && user && !user.confirmed)) {
    return (
      <div className="account">
        {mode === 'forgot' ? <ForgotPassword onSignedIn={onSignedIn} /> : <ConfirmEmail user={user!} sent={codeSent} onDone={onConfirmed} />}
      </div>
    );
  }
  return (
    <div className="account">
      {user ? <Profile user={user} /> : <SignInForm key={mode} joining={joining} expired={expired} onSignedIn={onSignedIn} />}
      {user && user.role !== 'fan' && <Portal role={user.role} />}
      {settings && (user || !joining) && (
        <section className="block" aria-labelledby="settings-title">
          <h2 id="settings-title">Settings</h2>
          <div className="settings">{settings}</div>
        </section>
      )}
      {!installed && (
        <section className="block" aria-labelledby="getapp-title">
          <h2 id="getapp-title">Get the app</h2>
          <AppLinks />
        </section>
      )}
      {user && <SignOut onSignedOut={onSignedOut} />}
      <section className="block" aria-labelledby="contact-title">
        <h2 id="contact-title">Questions or complaints</h2>
        <p>About a match, the chat, My Five or your account. Write to:</p>
        <ContactLink />
      </section>
    </div>
  );
}

/** Which field a refusal from the server is about. */
const FIELD_FOR: Record<number, string> = { 401: 'password', 409: 'email' };

function complaint(input: HTMLInputElement): string {
  if (input.validity.valueMissing) return `Enter your ${input.name}.`;
  if (input.type === 'email') return 'Enter a valid email address.';
  return 'Use at least 6 characters for the password.';
}

/** While busy, buttons are only marked as disabled, so the keyboard does not lose its place. */
function SignInForm(props: { joining: boolean; expired: boolean; onSignedIn: Props['onSignedIn'] }) {
  const { joining, expired, onSignedIn } = props;
  const question = waitingQuestion();
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);

  const refuse = (text: string, field?: string) => {
    setError({ field, text });
    if (field) form.current?.querySelector<HTMLInputElement>(`[name=${field}]`)?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const inputs = [...form.current!.querySelectorAll<HTMLInputElement>('.input')];
    const wrong = inputs.find((input) => !input.checkValidity());
    if (wrong) return refuse(complaint(wrong), wrong.name);

    const value = (name: string) => inputs.find((input) => input.name === name)!.value;
    setBusy(true);
    setError(null);
    try {
      if (joining) {
        const { user, codeSent } = await signUp(value('name'), value('email'), value('password'));
        onSignedIn(user, codeSent);
      } else {
        onSignedIn(await signIn(value('email'), value('password')));
      }
    } catch (err) {
      setBusy(false);
      const { message, status } = err as ApiError;
      refuse(message, FIELD_FOR[status]);
    }
  };

  const field = (name: string) => ({
    id: name,
    name,
    className: 'input',
    required: true,
    'aria-invalid': error?.field === name || undefined,
    'aria-describedby': error?.field === name ? 'form-error' : undefined,
  });

  return (
    <section aria-labelledby="account-title">
      <h1 id="account-title">{joining ? 'Create an account' : 'Sign in'}</h1>
      <p className="lede">
        {joining
          ? 'It takes a name, an email and a password.'
          : expired
            ? `Your last sign-in has ended. Sign in again to ${question ? `ask: “${question}”` : 'carry on.'}`
            : question
              ? `Sign in to ask: “${question}”`
              : 'Sign in to predict, chat and ask.'}
      </p>
      <form className="form" ref={form} onSubmit={submit} noValidate aria-busy={busy}>
        {joining && (
          <div className="field">
            <label htmlFor="name">Name</label>
            <input {...field('name')} type="text" autoComplete="nickname" maxLength={40} />
            <small>Other fans see it in chat and on the leaderboard.</small>
          </div>
        )}
        <div className="field">
          <label htmlFor="email">Email address</label>
          <input {...field('email')} type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            {...field('password')}
            type={show ? 'text' : 'password'}
            autoComplete={joining ? 'new-password' : 'current-password'}
            autoCapitalize="none"
            spellCheck={false}
            minLength={joining ? 6 : undefined}
            maxLength={72}
          />
          {joining && <small>At least 6 characters.</small>}
          <label className="check">
            <input type="checkbox" checked={show} onChange={(event) => setShow(event.target.checked)} />
            Show password
          </label>
        </div>
        <div>
          <p className="form__error" id="form-error" role="alert">
            {error?.text}
          </p>
          <button className="btn btn--primary" type="submit" aria-disabled={busy}>
            {joining ? (busy ? 'Creating' : 'Create account') : busy ? 'Signing in' : 'Sign in'}
          </button>
        </div>
      </form>
      {!joining && (
        <p className="alt">
          <a href="#forgot">Forgot your password?</a>
        </p>
      )}
      <p className={joining ? 'alt' : undefined}>
        {joining ? 'Already have an account?' : 'New here?'}{' '}
        <a href={joining ? '#account' : '#signup'}>{joining ? 'Sign in' : 'Create an account'}</a>
      </p>
    </section>
  );
}

const ROLES: Record<User['role'], string> = { fan: 'Fan', owner: 'Team owner', moderator: 'Moderator', admin: 'Admin' };

function Profile({ user }: { user: User }) {
  return (
    <section aria-labelledby="account-title">
      <h1 id="account-title">Your account</h1>
      <dl className="details">
        <div>
          <dt>Name</dt>
          <dd>{user.name}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>
            {user.email}
            {user.role !== 'admin' && user.confirmed !== undefined && (user.confirmed ? <small>Confirmed</small> : <a href="#confirm">Confirm it</a>)}
          </dd>
        </div>
        <div>
          <dt>Role</dt>
          <dd>{ROLES[user.role]}</dd>
        </div>
      </dl>
    </section>
  );
}

function SignOut({ onSignedOut }: { onSignedOut: () => void }) {
  const leave = () => {
    signOut();
    onSignedOut();
  };
  return (
    <button className="btn leave" type="button" onClick={leave}>
      Sign out
    </button>
  );
}

const PORTAL: Record<Exclude<User['role'], 'fan'>, [title: string, text: string, button: string]> = {
  admin: ['Admin portal', 'Set up matches, start and score them, look after the teams, and choose who may help you.', 'Manage matches'],
  moderator: ['Your matches', 'Start, pause and score the matches the admin gave you.', 'Manage matches'],
  owner: ['Your team', 'Fill its page, add players, and say who of them plays.', 'Manage your team'],
};

/** Hidden from fans to keep things tidy. What really stops them is the server. */
function Portal({ role }: { role: Exclude<User['role'], 'fan'> }) {
  const [title, text, button] = PORTAL[role];
  return (
    <section className="block" aria-labelledby="portal-title">
      <h2 id="portal-title">{title}</h2>
      <p className="portal__text">{text}</p>
      <a className="btn btn--primary" href="#admin">
        {button}
      </a>
    </section>
  );
}
