import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, space } from '../theme.ts';
import { Text } from './Text.tsx';

/** A question that comes up from the foot of the screen. The back gesture and a tap beside it close it. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <Modal transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.shade} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { maxHeight: height * 0.85 }]}>
        <ScrollView contentContainerStyle={[styles.inside, { paddingBottom: space.md + bottom }]}>
          <Text kind="h1">{title}</Text>
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  shade: { ...StyleSheet.absoluteFill, backgroundColor: color.ink, opacity: 0.7 },
  sheet: { marginTop: 'auto', borderTopWidth: 4, borderColor: color.accent, backgroundColor: color.paper },
  inside: { gap: space.sm, paddingHorizontal: space.md, paddingTop: space.lg },
});
