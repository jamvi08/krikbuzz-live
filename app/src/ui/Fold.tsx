import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, HAIR, space, TOUCH } from '../theme.ts';
import { Text } from './Text.tsx';

interface Props {
  title: string;
  /** At the end of the line, such as the score. */
  aside: string;
  unfolded?: boolean;
  children: ReactNode;
}

/** A line that opens to show more. What is inside is only drawn while it is open. */
export function Fold({ title, aside, unfolded = false, children }: Props) {
  const [open, setOpen] = useState(unfolded);
  return (
    <View style={styles.fold}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={({ pressed }) => [styles.line, pressed && styles.pressed]}>
        <Text kind="strong" style={styles.title}>
          {title}
        </Text>
        <Text kind="figure">{aside}</Text>
        <View style={[styles.arrow, open && styles.up]} />
      </Pressable>
      {open && <View style={styles.inside}>{children}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  fold: { borderTopWidth: HAIR, borderColor: color.rule },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: TOUCH },
  pressed: { backgroundColor: color.paper2 },
  title: { flex: 1 },
  arrow: { width: 9, height: 9, marginTop: -4, marginRight: space.xxs, borderColor: color.ink, borderRightWidth: 2, borderBottomWidth: 2, transform: [{ rotate: '45deg' }] },
  up: { marginTop: 4, transform: [{ rotate: '225deg' }] },
  inside: { paddingBottom: space.lg },
});
