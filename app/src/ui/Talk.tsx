import type { ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

/** A conversation above, and the box to write in below. The box stays on top of the keyboard. */
export function Talk({ children, foot }: { children: ReactNode; foot: ReactNode }) {
  const { width } = useWindowDimensions();
  return (
    <KeyboardAvoidingView behavior="padding" automaticOffset style={[styles.fill, { width }]}>
      <View style={styles.fill}>{children}</View>
      {foot}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
