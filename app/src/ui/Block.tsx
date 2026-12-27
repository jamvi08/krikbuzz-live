import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { space } from '../theme.ts';
import { Text } from './Text.tsx';

/** A part of a screen with a heading. */
export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.block}>
      <Text kind="h2" style={styles.title}>
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { marginTop: space.xl, paddingHorizontal: space.md },
  title: { marginBottom: space.sm },
});
