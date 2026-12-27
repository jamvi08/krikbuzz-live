import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useMatches } from '../matches/list.ts';
import { color, space } from '../theme.ts';
import { Button } from './Button.tsx';
import { Text } from './Text.tsx';

/** In place of a match that is not shown any more. */
export function Gone() {
  const { list } = useMatches();
  return (
    <View style={styles.notice} accessibilityLiveRegion="polite">
      <Text kind="h1">This match is not on</Text>
      <Text style={styles.quiet}>It may have been taken off. If it comes back while you are here, it will show by itself.</Text>
      {list !== null && list.length > 0 && <Button primary title="See all matches" onPress={() => router.navigate('/matches')} style={styles.all} />}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { gap: space.xs, padding: space.md, paddingTop: space.lg },
  quiet: { color: color.muted },
  all: { marginTop: space.sm },
});
