import { router, usePathname } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { useBoard } from '../live/match.ts';
import { useMany } from '../matches/list.ts';
import { color, HAIR, space, TOUCH } from '../theme.ts';
import { Text } from './Text.tsx';

/** The screens that are about one match. */
export const ABOUT_IT = ['/', '/predict', '/chat', '/ask'];

/** Which match this is, and the way to the others. Only there if there are others. */
export function Which() {
  const path = usePathname();
  const many = useMany();
  const versus = useBoard(({ match }) => match?.teams.map(({ short }) => short).join(' v ') ?? 'This match');
  if (many < 2 || !ABOUT_IT.includes(path)) return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${versus}. See all ${many} matches`} onPress={() => router.navigate('/matches')} style={({ pressed }) => [styles.which, pressed && styles.pressed]}>
      <Text kind="h2">{versus}</Text>
      <View style={styles.more}>
        <Text kind="label">{many} matches</Text>
        <View style={styles.arrow} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  which: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: TOUCH, paddingHorizontal: space.md, borderBottomWidth: HAIR, borderColor: color.rule, backgroundColor: color.paper },
  pressed: { backgroundColor: color.paper2 },
  more: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  arrow: { width: 9, height: 9, marginRight: space.xxs, borderColor: color.ink, borderTopWidth: 2, borderRightWidth: 2, transform: [{ rotate: '45deg' }] },
});
