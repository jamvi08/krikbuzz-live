import { plural } from '@web/scoring.ts';
import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View, type TextInput } from 'react-native';
import type { ApiError } from '../account/session.ts';
import { BAR, color, font, space, type } from '../theme.ts';
import { Button } from './Button.tsx';
import { Input } from './Field.tsx';
import { Text } from './Text.tsx';

interface Props {
  label: string;
  max: number;
  action: string;
  /** What the button says while it is being sent. */
  busyAction: string;
  /** What to say when there is no text. */
  empty: string;
  /** If this fails, the text comes back into the box with the reason below it. */
  submit: (text: string) => Promise<void>;
}

/** The box at the foot of the chat and of Ask. */
export function Composer({ label, max, action, busyAction, empty, submit }: Props) {
  const [length, setLength] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<TextInput>(null);
  const typed = useRef('');
  // Not in send itself: the phone ignores it until the field has drawn its last letter.
  const [sent, setSent] = useState(0);
  useLayoutEffect(() => {
    if (sent) input.current?.clear();
  }, [sent]);
  const left = max - length;

  const send = async () => {
    if (busy) return;
    // What is really in the box: the last render may be a few letters behind a fast typist.
    const text = typed.current;
    if (!text.trim()) {
      setError(empty);
      return input.current?.focus();
    }
    setBusy(true);
    setError('');
    // Empty at once, for the keyboard stays open: what is typed from now on is the next message.
    typed.current = '';
    setLength(0);
    setSent((n) => n + 1);
    try {
      await submit(text.trim());
    } catch (err) {
      typed.current = [text, typed.current].filter(Boolean).join(' ').slice(0, max);
      setLength(typed.current.length);
      input.current?.setNativeProps({ text: typed.current });
      setError((err as ApiError).message);
    }
    setBusy(false);
  };

  return (
    <View style={styles.box}>
      <View style={styles.line}>
        <Text kind="label">{label}</Text>
        {left < 50 && <Text kind="note">{plural(left, 'character')} left</Text>}
      </View>
      <View style={styles.row}>
        <Input
          ref={input}
          accessibilityLabel={label}
          style={styles.input}
          onChangeText={(next) => {
            typed.current = next;
            setLength(next.length);
            setError('');
          }}
          invalid={error !== ''}
          maxLength={max}
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={send}
        />
        <Button primary title={busy ? busyAction : action} busy={busy} onPress={send} />
      </View>
      <View accessibilityLiveRegion="assertive">{error !== '' && <Text style={styles.error}>{error}</Text>}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.xxs, paddingHorizontal: space.md, paddingVertical: space.sm, borderTopWidth: BAR, borderColor: color.rule2, backgroundColor: color.paper },
  line: { flexDirection: 'row', justifyContent: 'space-between' },
  row: { flexDirection: 'row', gap: space.xs },
  input: { flex: 1 },
  error: { ...font.strong, ...type.sm, color: color.error },
});
