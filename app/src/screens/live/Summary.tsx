import { StyleSheet, View } from 'react-native';
import { useBoard } from '@/live/match.ts';
import { BAR, color, font, HAIR, space } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Text } from '@/ui/Text.tsx';

/** About the last innings that ended, until the next one does. */
export function Summary() {
  const summary = useBoard((board) => board.summary);
  const loop = useBoard((board) => board.state?.loop);
  // Staff can take back the ball that ended an innings. What was written about it is not true any more.
  const ended = useBoard(({ summary, state }) => summary !== null && (summary.loop !== state?.loop || state.innings[summary.innings - 1]?.done === true));
  if (!summary || !ended) return null;
  return (
    <Block title={summary.loop !== loop ? 'Last match' : summary.innings === 1 ? 'First innings' : 'Match summary'}>
      <Text kind="strong" style={styles.score}>
        {summary.team} <Text style={styles.figure}>{summary.score}</Text>
      </Text>
      <Text>{summary.text}</Text>
      <View style={styles.highlights}>
        {summary.highlights.map((text, i) => (
          <View key={text} style={[styles.highlight, i > 0 && styles.ruled]}>
            <Text>{text}</Text>
          </View>
        ))}
      </View>
      {summary.by === 'ai' && (
        <Text kind="note" style={styles.note}>
          Written by AI. Every number comes from the scorecard.
        </Text>
      )}
    </Block>
  );
}

const styles = StyleSheet.create({
  score: { marginBottom: space.sm },
  figure: { ...font.figure },
  highlights: { marginTop: space.md, borderTopWidth: BAR, borderBottomWidth: BAR, borderColor: color.rule2 },
  highlight: { paddingVertical: space.sm },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  note: { marginTop: space.sm },
});
