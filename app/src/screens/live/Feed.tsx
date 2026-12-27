import { ballSymbol } from '@web/scoring.ts';
import { FlashList } from '@shopify/flash-list';
import { memo, useState } from 'react';
import { StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useBoard } from '@/live/match.ts';
import { feedReader, type FeedRow } from '@/live/read.ts';
import { BAR, color, font, HAIR, space } from '@/theme.ts';
import { Chip } from '@/ui/Chip.tsx';
import { Text } from '@/ui/Text.tsx';
import { AtTheCrease, ThisOver } from './Crease.tsx';
import { Score } from './Score.tsx';
import { Scorecard } from './Scorecard.tsx';
import { Summary } from './Summary.tsx';

const readFeed = feedReader();
const keyOf = ({ seq }: FeedRow) => String(seq);
const typeOf = ({ end }: FeedRow) => (end ? 'end' : 'ball');
const draw = ({ item }: { item: FeedRow }) => <Row row={item} />;

/** The whole Live screen is one list: the scoreboard is its head, and below it comes every ball. */
export function Feed() {
  const rows = useBoard(readFeed);
  // While the fan reads older balls, a new one must not push them away. At the scoreboard it must not move that.
  const [head, setHead] = useState(Infinity);
  const [reading, setReading] = useState(false);
  const scrolled = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => setReading(nativeEvent.contentOffset.y > head);
  return (
    <FlashList
      data={rows}
      keyExtractor={keyOf}
      getItemType={typeOf}
      renderItem={draw}
      onScroll={scrolled}
      maintainVisibleContentPosition={{ disabled: !reading }}
      ListHeaderComponent={
        <View onLayout={({ nativeEvent }) => setHead(nativeEvent.layout.height)}>
          <Head />
        </View>
      }
      ListFooterComponent={<View style={styles.foot} />}
    />
  );
}

function Head() {
  const written = useBoard((board) => board.lines.size > 0);
  const empty = useBoard((board) => board.balls.length === 0);
  return (
    <View>
      <Score />
      <ThisOver />
      <AtTheCrease />
      <Summary />
      <Scorecard />
      <View style={styles.title}>
        <Text kind="h2">Ball by ball</Text>
        {written && <Text kind="note">Commentary by AI, from the ball data.</Text>}
        {empty && <Text kind="note">The first ball is on its way.</Text>}
      </View>
    </View>
  );
}

const Row = memo(function Row({ row }: { row: FeedRow }) {
  return (
    <View style={styles.row}>
      {row.end && (
        <View style={styles.mark} accessible>
          <Text kind="strong">{row.end.title}</Text>
          <Text kind="figure">{row.end.score}</Text>
        </View>
      )}
      <View style={[styles.ball, !row.end && styles.ruled]} accessible>
        <Chip symbol={ballSymbol(row.ball)} />
        <View style={styles.words}>
          <Text kind="label" style={styles.who}>
            <Text style={styles.number}>{row.number}</Text> {row.who}
          </Text>
          <Text>{row.text}</Text>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  title: { marginTop: space.xl, marginBottom: space.xs, paddingHorizontal: space.md },
  foot: { height: space.xl },
  row: { paddingHorizontal: space.md },
  ball: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingVertical: space.sm },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  words: { flex: 1 },
  who: { color: color.muted },
  number: { ...font.figure },
  mark: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, marginVertical: space.xs, paddingHorizontal: space.md, paddingVertical: space.sm, borderTopWidth: BAR, borderColor: color.rule2, backgroundColor: color.paper2 },
});
