import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TABS } from '../theme.ts';

/** A conversation above, and the box to write in below. The box moves up with the keyboard, which first covers the tabs. */
export function Talk({ children, foot }: { children: ReactNode; foot: ReactNode }) {
  const below = TABS + useSafeAreaInsets().bottom;
  const { height } = useReanimatedKeyboardAnimation();
  const lifted = useAnimatedStyle(() => ({ paddingBottom: Math.max(0, Math.abs(height.value) - below) }), [below]);
  return (
    <Animated.View style={[styles.fill, lifted]}>
      <View style={styles.fill}>{children}</View>
      {foot}
    </Animated.View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
