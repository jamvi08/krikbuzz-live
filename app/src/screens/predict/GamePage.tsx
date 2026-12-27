import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { space } from '@/theme.ts';
import { Text } from '@/ui/Text.tsx';

interface Props {
  /** Another step starts at the top. */
  step: string;
  /** It begins with the dark band, which fills the top. */
  band?: boolean;
  children: ReactNode;
  /** Stays above the tabs while the page scrolls. */
  foot?: ReactNode;
}

/** The frame around every step of the game. */
export function GamePage({ step, band, children, foot }: Props) {
  return (
    <View style={styles.all}>
      <ScrollView key={step} contentContainerStyle={[styles.page, band && styles.band]}>
        {children}
        <Text kind="note" style={styles.free}>
          Free to play. No money, no prizes.
        </Text>
      </ScrollView>
      {foot}
    </View>
  );
}

const styles = StyleSheet.create({
  all: { flex: 1 },
  page: { paddingTop: space.lg, paddingBottom: space.xl },
  band: { paddingTop: 0 },
  free: { marginTop: space.xl, paddingHorizontal: space.md },
});
