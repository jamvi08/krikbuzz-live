import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { session, useAccount } from '@/account/account.ts';
import { isCode, NO_CODE } from '@/account/session.ts';
import { goBack } from '@/account/way.ts';
import { Again, CodeField, FormPage, Submit, useAction } from '@/screens/account/parts.tsx';
import { Link } from '@/ui/Link.tsx';
import { say } from '@/ui/notice.ts';
import { Text } from '@/ui/Text.tsx';

/** With `sent`, a code is already on its way, because they have just signed up. */
export default function Confirm() {
  const { sent } = useLocalSearchParams<{ sent?: string }>();
  const { user } = useAccount();
  const [waiting, setWaiting] = useState(sent === '1');
  const [code, setCode] = useState('');
  const { busy, error, setError, run } = useAction();
  if (!user) return <Redirect href="/account" />;

  const submit = () => {
    if (!waiting) return void run(async () => { await session.sendCode(); setWaiting(true); });
    if (!isCode(code)) return setError(NO_CODE);
    void run(async () => {
      await session.confirmEmail(code);
      say('Your email is confirmed');
      goBack();
    }, () => 'code');
  };
  return (
    <FormPage
      title={waiting ? 'Check your email' : 'Confirm your email'}
      lede={
        <>
          {waiting ? 'We sent a code to ' : 'We will send a code to '}
          <Text kind="strong">{user.email}</Text>.{waiting && ' If you cannot find it, look in the spam folder.'}
        </>
      }
    >
      {waiting && <CodeField value={code} onChange={setCode} invalid={error?.field === 'code'} onSubmit={submit} />}
      <Submit error={error} busy={busy} onPress={submit} title={waiting ? 'Confirm' : 'Send the code'} />
      {waiting && <Again send={session.sendCode} />}
      <Link title="Do this later" onPress={goBack} />
    </FormPage>
  );
}
