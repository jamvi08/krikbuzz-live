import { useState, type Ref } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { BAR, color, font, HAIR, RADIUS, space, TOUCH, type } from '../theme.ts';
import { Text } from './Text.tsx';

/** Without `value`: the phone alone owns the text while you type. Written back by React, fast typing swaps letters. */
type Typed = Omit<TextInputProps, 'value'>;

interface Props extends Typed {
  label: string;
  hint?: string;
  invalid?: boolean;
  ref?: Ref<TextInput>;
}

export function Field({ label, hint, invalid = false, style, ref, ...input }: Props) {
  return (
    <View style={styles.field}>
      <Text kind="label">{label}</Text>
      <Input ref={ref} accessibilityLabel={hint ? `${label}. ${hint}` : label} invalid={invalid} style={style} {...input} />
      {hint !== undefined && <Text kind="note">{hint}</Text>}
    </View>
  );
}

export function Input({ invalid = false, style, ref, ...input }: Typed & { invalid?: boolean; ref?: Ref<TextInput> }) {
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      ref={ref}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      cursorColor={color.accentDeep}
      selectionColor={color.accent}
      placeholderTextColor={color.muted}
      style={[styles.input, focused && styles.focused, invalid && styles.invalid, style]}
      {...input}
    />
  );
}

const styles = StyleSheet.create({
  field: { gap: space.xxs },
  // The thicker edge takes its room from the padding, so nothing moves.
  input: { ...font.body, fontSize: type.md.fontSize, minHeight: TOUCH, paddingHorizontal: space.sm, paddingVertical: space.xs, borderWidth: HAIR, borderColor: color.muted, borderRadius: RADIUS, color: color.ink },
  focused: { borderWidth: BAR, borderColor: color.accentDeep, paddingHorizontal: space.sm - 1, paddingVertical: space.xs - 1 },
  invalid: { borderColor: color.error },
});
