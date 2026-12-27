import { Pressable, StyleSheet, View } from 'react-native';
import { BAR, color, RADIUS, space, TOUCH } from '../theme.ts';
import { Text } from './Text.tsx';

export function Check({ title, checked, onChange }: { title: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => onChange(!checked)} style={styles.row}>
      <View style={[styles.box, checked && styles.checked]}>{checked && <View style={styles.tick} />}</View>
      <Text kind="label">{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: space.xs, minHeight: TOUCH, paddingRight: space.sm },
  box: { alignItems: 'center', width: 20, height: 20, borderWidth: BAR, borderColor: color.ink, borderRadius: RADIUS },
  checked: { backgroundColor: color.ink },
  tick: { width: 6, height: 11, marginTop: 1, borderColor: color.accent, borderRightWidth: 2, borderBottomWidth: 2, transform: [{ rotate: '45deg' }] },
});
