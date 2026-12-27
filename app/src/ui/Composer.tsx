import { plural } from '@web/scoring.ts';
import { useRef, useState } from 'react';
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
  /** If this fails, the text stays in the box with the reason above it. */
  submit: (text: string) => Promise<void>;
}

/** The box at the foot of the chat and of Ask. */
export function Composer({ label, max, action, busyAction, empty, submit }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<TextInput>(null);
  const left = max - text.length;

  const send = async () => {
    if (busy) return;
    if (!text.trim()) {
      setError(empty);
      return input.current?.focus();
    }
    setBusy(true);
    setError('');
    try {
      await submit(text.trim());
      setText('');
    } catch (err) {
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
          value={text}
          onChangeText={(next) => {
            setText(next);
            setError('');
          }}
          editable={!busy}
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
