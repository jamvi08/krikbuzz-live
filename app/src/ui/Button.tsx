import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { BAR, color, font, RADIUS, space, TOUCH, type } from '../theme.ts';
import { Text } from './Text.tsx';

interface Props {
  title: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
  label?: string;
  style?: StyleProp<ViewStyle>;
}

export function Button({ title, onPress, primary = false, busy = false, label, style }: Props) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled: busy, busy }}
      onPress={busy ? undefined : onPress}
      style={({ pressed }) => [styles.button, primary && styles.primary, pressed && (primary ? styles.primaryPressed : styles.pressed), busy && styles.busy, style]}
    >
      <Text style={styles.title}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: TOUCH,
    paddingHorizontal: space.lg,
    paddingVertical: space.xs,
    borderWidth: BAR,
    borderColor: color.ink,
    borderRadius: RADIUS,
  },
  pressed: { backgroundColor: color.paper3 },
  primary: { borderColor: color.accent, backgroundColor: color.accent },
  primaryPressed: { borderColor: color.accentPressed, backgroundColor: color.accentPressed },
  busy: { opacity: 0.55 },
  title: { ...font.display, ...type.md, lineHeight: 20, color: color.ink, letterSpacing: 0.3, textTransform: 'uppercase' },
});
