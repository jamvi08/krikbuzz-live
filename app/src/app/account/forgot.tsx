import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { session } from '@/account/account.ts';
import { isCode, isEmail, NO_CODE, SHORT } from '@/account/session.ts';
import { goBack } from '@/account/way.ts';
import { Again, CodeField, FormPage, Submit, useAction } from '@/screens/account/parts.tsx';
import { Check } from '@/ui/Check.tsx';
import { Field } from '@/ui/Field.tsx';
import { Link } from '@/ui/Link.tsx';
import { say } from '@/ui/notice.ts';
import { Text } from '@/ui/Text.tsx';

export default function Forgot() {
  const [email, setEmail] = useState('');
  const [asked, setAsked] = useState(false);
  const { busy, error, setError, run } = useAction();

  if (asked) return <Choose email={email.trim()} onOther={() => setAsked(false)} />;
  const ask = () => {
    if (!isEmail(email)) return setError({ text: 'Enter a valid email address.', field: 'email' });
    void run(async () => { await session.forgotPassword(email.trim()); setAsked(true); }, () => 'email');
  };
  return (
    <FormPage title="Forgot your password?" lede="Enter your email address, and we will send you a code to choose a new one.">
      <Field label="Email address" value={email} onChangeText={setEmail} invalid={error?.field === 'email'} keyboardType="email-address" autoComplete="email" autoCapitalize="none" autoCorrect={false} returnKeyType="send" onSubmitEditing={ask} />
      <Submit error={error} busy={busy} title="Send the code" onPress={ask} />
      <Link title="Back to sign in" onPress={() => router.back()} />
    </FormPage>
  );
}

function Choose({ email, onOther }: { email: string; onOther: () => void }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const { busy, error, setError, run } = useAction();
  const change = () => {
    if (!isCode(code)) return setError(NO_CODE);
    if (password.length < 6) return setError(SHORT);
    void run(async () => {
      const user = await session.resetPassword(email, code, password);
      say(`Signed in as ${user.name}`);
      goBack();
    }, () => 'code');
  };
  return (
    <FormPage
      title="Choose a new password"
      lede={
        <>
          If <Text kind="strong">{email}</Text> has an account, a code is on its way there. If you cannot find it, look in the spam folder.
        </>
      }
    >
      <CodeField value={code} onChange={setCode} invalid={error?.field === 'code'} />
      <View>
        <Field
          label="New password"
          hint="At least 6 characters. Everyone else who is signed in to this account is signed out."
          value={password}
          onChangeText={setPassword}
          invalid={error?.field === 'password'}
          secureTextEntry={!show}
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={72}
          onSubmitEditing={change}
        />
        <Check title="Show password" checked={show} onChange={setShow} />
      </View>
      <Submit error={error} busy={busy} title="Change password" onPress={change} />
      <Again send={() => session.forgotPassword(email)} />
      <Link title="Use another email address" onPress={onOther} />
    </FormPage>
  );
}
