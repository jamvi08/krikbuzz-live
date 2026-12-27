import { Pressable, StyleSheet } from 'react-native';
import { color, space, TOUCH } from '../theme.ts';
import { Text } from './Text.tsx';

/** Text that does something. */
export function Link({ title, onPress, busy = false }: { title: string; onPress: () => void; busy?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} onPress={busy ? undefined : onPress} style={({ pressed }) => [styles.link, pressed && styles.pressed, busy && styles.busy]}>
      <Text kind="strong" style={styles.text}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: TOUCH, paddingRight: space.sm },
  pressed: { backgroundColor: color.paper2 },
  busy: { opacity: 0.55 },
  text: { textDecorationLine: 'underline' },
});
