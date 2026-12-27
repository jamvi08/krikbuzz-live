import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { HAIR, color, space } from '@/theme.ts';
import { Text } from '@/ui/Text.tsx';

interface Props {
  title: string;
  /** What it does, in a sentence. */
  note: string;
  /** The button that changes it. */
  action?: ReactNode;
  first?: boolean;
  children?: ReactNode;
}

/** One of this phone's own choices. */
export function Setting({ title, note, action, first = false, children }: Props) {
  return (
    <View style={[styles.setting, !first && styles.next]}>
      <View style={styles.row}>
        <Text kind="h2" style={styles.title}>
          {title}
        </Text>
        {action}
      </View>
      <Text kind="note">{note}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  setting: { gap: space.xs, paddingVertical: space.md },
  next: { borderTopWidth: HAIR, borderColor: color.rule },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  title: { flexShrink: 1 },
});
