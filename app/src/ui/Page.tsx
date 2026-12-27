import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { space, TOUCH } from '../theme.ts';

/** A screen that scrolls, and keeps the field that is being typed in above the keyboard. */
export function Page({ children }: { children: ReactNode }) {
  return (
    <KeyboardAwareScrollView bottomOffset={TOUCH + space.xl} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      {children}
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({ page: { paddingVertical: space.md, paddingBottom: space.xl * 2 } });
