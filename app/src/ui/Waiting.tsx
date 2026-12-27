import { StyleSheet, View } from 'react-native';
import { match, useBoard } from '../live/match.ts';
import { color, space } from '../theme.ts';
import { Button } from './Button.tsx';
import { Text } from './Text.tsx';

/** What to show until the match has arrived. */
export function Waiting({ what = 'the match' }: { what?: string }) {
  const lost = useBoard((board) => board.offline || board.failures >= 3);
  if (lost) {
    return (
      <View style={styles.notice} accessibilityLiveRegion="assertive">
        <Text kind="h1">We can’t reach {what}</Text>
        <Text style={styles.quiet}>Check your connection. We keep trying in the background.</Text>
        <Button title="Try again" onPress={match.retry} style={styles.again} />
      </View>
    );
  }
  return (
    <View accessible accessibilityLabel={`Loading ${what}`}>
      <View style={styles.score} />
      {[1, 2, 3].map((row) => (
        <View key={row} style={styles.row} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { gap: space.xs, padding: space.md, paddingTop: space.lg },
  quiet: { color: color.muted },
  again: { marginTop: space.sm },
  score: { height: 344, marginBottom: space.xl, backgroundColor: color.paper2 },
  row: { height: 48, marginTop: space.sm, marginHorizontal: space.md, backgroundColor: color.paper2 },
});
