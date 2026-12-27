import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBoard } from '../live/match.ts';
import { statusText } from '../live/store.ts';
import { BAR, color, space } from '../theme.ts';
import { Text } from './Text.tsx';
import { Which } from './Which.tsx';

export function TopBar() {
  const { top } = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: top }]}>
      <View style={styles.row}>
        <Text kind="h1">Krikbuzz Live</Text>
        <Status />
      </View>
      <Which />
    </View>
  );
}

function Status() {
  const text = useBoard(statusText);
  const live = text === 'Live';
  return (
    <View style={styles.status} accessible accessibilityLiveRegion="polite" accessibilityLabel={text}>
      <View style={[styles.dot, live ? styles.on : styles.waiting]} />
      <Text kind="label" style={!live && styles.quiet}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomWidth: BAR, borderColor: color.rule2, backgroundColor: color.paper },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56, paddingHorizontal: space.md },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  on: { backgroundColor: color.accentDeep },
  waiting: { borderWidth: 2, borderColor: color.muted },
  quiet: { color: color.muted },
});
