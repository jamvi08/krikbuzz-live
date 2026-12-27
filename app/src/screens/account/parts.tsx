import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ApiError, Wrong } from '@/account/session.ts';
import { color, font, space, TOUCH, type } from '@/theme.ts';
import { Button } from '@/ui/Button.tsx';
import { Field } from '@/ui/Field.tsx';
import { Link } from '@/ui/Link.tsx';
import { Page } from '@/ui/Page.tsx';
import { Text } from '@/ui/Text.tsx';

/** What the account forms share. */

export function FormPage({ title, lede, children }: { title: string; lede: ReactNode; children: ReactNode }) {
  return (
    <Page>
      <View style={styles.page}>
        <Text kind="h1">{title}</Text>
        <Text style={styles.lede}>{lede}</Text>
        {children}
      </View>
    </Page>
  );
}

/** Runs one thing at a time and remembers what went wrong. While busy, a second tap does nothing. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Wrong | null>(null);
  const run = async (action: () => Promise<void>, fieldFor: (status: number) => string | undefined = () => undefined) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      const { message, status } = err as ApiError;
      setError({ text: message, field: fieldFor(status) });
    }
    setBusy(false);
  };
  return { busy, error, setError, run };
}

export function Submit({ error, busy, title, onPress }: { error: Wrong | null; busy: boolean; title: string; onPress: () => void }) {
  return (
    <View style={styles.submit}>
      <View accessibilityLiveRegion="assertive">{error && <Text style={styles.error}>{error.text}</Text>}</View>
      <Button primary title={title} busy={busy} onPress={onPress} />
    </View>
  );
}

/** The phone offers the code by itself when it can. */
export function CodeField({ value, onChange, invalid, onSubmit }: { value: string; onChange: (code: string) => void; invalid: boolean; onSubmit?: () => void }) {
  return (
    <Field
      label="Code"
      hint="Six digits. It works for 10 minutes."
      value={value}
      onChangeText={onChange}
      invalid={invalid}
      autoFocus
      keyboardType="number-pad"
      autoComplete="one-time-code"
      maxLength={9}
      onSubmitEditing={onSubmit}
      style={styles.code}
    />
  );
}

/** Asks for a code once more, and says that it is on its way. */
export function Again({ send }: { send: () => Promise<unknown> }) {
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState(false);
  const again = () => {
    setSent(false);
    void run(async () => {
      await send();
      setSent(true);
    });
  };
  const text = error?.text ?? (sent ? 'A new code is on its way.' : '');
  return (
    <View>
      <Link title="Send a new code" onPress={again} busy={busy} />
      <View accessibilityLiveRegion="polite">{text !== '' && <Text kind="note">{text}</Text>}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.md, paddingHorizontal: space.md },
  lede: { marginTop: -space.xxs, color: color.muted },
  submit: { gap: space.sm },
  error: { ...font.strong, ...type.sm, color: color.error },
  code: { ...font.figure, fontSize: type.xxl.fontSize, width: 200, minHeight: TOUCH + space.xs, letterSpacing: 3 },
});
