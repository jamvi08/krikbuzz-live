import { StyleSheet, View } from 'react-native';
import { BAR, color, HAIR, space } from '@/theme.ts';
import { Text } from '@/ui/Text.tsx';

export interface Line {
  rank: number;
  userId: string;
  name: string;
  points: string | number;
  /** Under the name. */
  small?: string;
}

/** A table of fans. The line of whoever holds this phone stands out. */
export function Places({ lines, userId }: { lines: Line[]; userId?: string }) {
  return (
    <View style={styles.board}>
      <View style={styles.head} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text kind="label" style={[styles.rank, styles.quiet]}>
          Rank
        </Text>
        <Text kind="label" style={[styles.fan, styles.quiet]}>
          Fan
        </Text>
        <Text kind="label" style={styles.quiet}>
          Points
        </Text>
      </View>
      {lines.map((line, i) => (
        <Place key={line.userId} {...line} you={line.userId === userId} first={i === 0} />
      ))}
    </View>
  );
}

function Place({ rank, name, points, small, you, first }: Line & { you: boolean; first: boolean }) {
  const under = [you && 'You', small].filter(Boolean).join(', ');
  return (
    <View style={[styles.place, !first && styles.ruled, you && styles.you]} accessible accessibilityLabel={`Rank ${rank}, ${name}${under && `, ${under.toLowerCase()}`}, ${points} points`}>
      <Text kind="figure" style={styles.rank}>
        {rank}
      </Text>
      <View style={styles.fan}>
        <Text kind="strong">{name}</Text>
        {under !== '' && <Text kind="note">{under}</Text>}
      </View>
      <View style={you && styles.points}>
        <Text kind="figure">{points}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  board: { borderBottomWidth: BAR, borderColor: color.rule2 },
  head: { flexDirection: 'row', paddingHorizontal: space.sm, paddingVertical: space.xs, borderBottomWidth: BAR, borderColor: color.rule2 },
  quiet: { color: color.muted },
  rank: { minWidth: 52 },
  fan: { flex: 1 },
  place: { flexDirection: 'row', alignItems: 'flex-start', padding: space.sm },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  you: { backgroundColor: color.paper2 },
  points: { marginRight: -space.xs, paddingHorizontal: space.xs, backgroundColor: color.accent },
});
