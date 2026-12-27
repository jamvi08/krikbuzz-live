import { StyleSheet, View } from 'react-native';
import { color, RADIUS, space } from '../theme.ts';
import { Text } from './Text.tsx';

/** What a ball brought, in one to three letters. */
export function Chip({ symbol, label }: { symbol: string; label?: string }) {
  const kind = symbol === 'W' ? 'wicket' : symbol === '4' || symbol === '6' ? 'boundary' : /^0$|[a-z]/.test(symbol) ? 'quiet' : null;
  return (
    <View style={[styles.chip, kind === 'wicket' && styles.wicket, kind === 'boundary' && styles.boundary]} accessible={label !== undefined} accessibilityLabel={label}>
      <Text kind="figure" maxFontSizeMultiplier={1.4} style={[kind === 'quiet' && styles.quiet, kind === 'boundary' && styles.onInk, symbol.length > 2 && styles.long]}>
        {symbol}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { alignItems: 'center', justifyContent: 'center', minWidth: 36, minHeight: 36, paddingHorizontal: space.xxs, borderRadius: RADIUS, backgroundColor: color.paper2 },
  wicket: { backgroundColor: color.accent },
  boundary: { backgroundColor: color.ink },
  quiet: { color: color.muted },
  onInk: { color: color.paper },
  long: { fontSize: 13 },
});
