import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { View, type TextInput } from 'react-native';
import { session } from '@/account/account.ts';
import { complaint, type Wrong } from '@/account/session.ts';
import { goBack } from '@/account/way.ts';
import { Check } from '@/ui/Check.tsx';
import { Field } from '@/ui/Field.tsx';
import { Link } from '@/ui/Link.tsx';
import { say } from '@/ui/notice.ts';
import { Submit, useAction } from './parts.tsx';

/** Which field a refusal from the server is about. */
const fieldFor = (status: number) => ({ 401: 'password', 409: 'email' })[status];

/** Signing in, and with `joining` signing up. */
export function SignInForm({ joining = false }: { joining?: boolean }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const { busy, error, setError, run } = useAction();
  const emailInput = useRef<TextInput>(null);
  const passwordInput = useRef<TextInput>(null);

  /** The complaint goes as soon as you start to mend it. */
  const typing = (set: (text: string) => void) => (text: string) => {
    set(text);
    if (error) setError(null);
  };
  const refuse = (wrong: Wrong) => {
    setError(wrong);
    if (wrong.field === 'email') emailInput.current?.focus();
    if (wrong.field === 'password') passwordInput.current?.focus();
  };
  const submit = () => {
    const wrong = complaint({ name: joining ? name : undefined, email, password });
    if (wrong) return refuse(wrong);
    void run(async () => {
      if (!joining) {
        const user = await session.signIn(email.trim(), password);
        say(`Signed in as ${user.name}`);
        return goBack();
      }
      const { user, codeSent } = await session.signUp(name.trim(), email.trim(), password);
      say(`Signed in as ${user.name}`);
      if (codeSent) router.replace('/account/confirm?sent=1');
      else goBack();
    }, fieldFor);
  };

  return (
    <>
      {joining && (
        <Field
          label="Name"
          hint="Other fans see it in chat and on the leaderboard."
          onChangeText={typing(setName)}
          invalid={error?.field === 'name'}
          autoComplete="username-new"
          maxLength={40}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => emailInput.current?.focus()}
        />
      )}
      <Field
        ref={emailInput}
        label="Email address"
        onChangeText={typing(setEmail)}
        invalid={error?.field === 'email'}
        keyboardType="email-address"
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordInput.current?.focus()}
      />
      <View>
        <Field
          ref={passwordInput}
          label="Password"
          hint={joining ? 'At least 6 characters.' : undefined}
          onChangeText={typing(setPassword)}
          invalid={error?.field === 'password'}
          secureTextEntry={!show}
          autoComplete={joining ? 'new-password' : 'current-password'}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={72}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
        <Check title="Show password" checked={show} onChange={setShow} />
      </View>
      <Submit error={error} busy={busy} onPress={submit} title={joining ? (busy ? 'Creating' : 'Create account') : busy ? 'Signing in' : 'Sign in'} />
      <View>
        {!joining && <Link title="Forgot your password?" onPress={() => router.push('/account/forgot')} />}
        <Link
          title={joining ? 'I already have an account' : 'New here? Create an account'}
          onPress={() => (joining ? router.back() : router.push('/account/signup'))}
        />
      </View>
    </>
  );
}

export function signInLede(expired: boolean) {
  return expired ? 'Your last sign-in has ended. Sign in again to carry on.' : 'Sign in to play My Five, chat and ask.';
}

