import type { MatchSummary } from '@web/types.ts';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useBoard } from '@/live/match.ts';
import { pickMatch, refreshMatches, useMatches } from '@/matches/list.ts';
import { heading, sections, sides, standing } from '@/matches/words.ts';
import { BAR, color, font, HAIR, space, type } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Button } from '@/ui/Button.tsx';
import { Text } from '@/ui/Text.tsx';

/** Every match there is, to choose the one to watch. */
export default function Matches() {
  const { list, failed } = useMatches();
  const watching = useBoard((board) => board.id);
  const [pulled, setPulled] = useState(false);
  useFocusEffect(useCallback(() => void refreshMatches(), []));
  const pull = async () => {
    setPulled(true);
    await refreshMatches();
    setPulled(false);
  };
  if (!list && failed) {
    return (
      <View style={styles.notice} accessibilityLiveRegion="assertive">
        <Text kind="h1">We can’t load the matches</Text>
        <Text style={styles.quiet}>Check your connection, then try again.</Text>
        <Button title="Try again" onPress={() => void refreshMatches()} style={styles.again} />
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.page} refreshControl={<RefreshControl refreshing={pulled} onRefresh={pull} colors={[color.ink]} />}>
      <View style={styles.top}>
        <Text kind="h1">Matches</Text>
        <Text style={styles.quiet}>
          {!list ? 'Loading the matches' : list.length > 0 ? 'Pick the one you want to watch. Pull down for the latest scores.' : 'There is no match at the moment. Look again later.'}
        </Text>
      </View>
      {sections(list ?? []).map(({ title, matches }) => (
        <Block key={title} title={title}>
          <View style={styles.list}>
            {matches.map((match, i) => (
              <Fixture key={match.id} match={match} first={i === 0} watching={match.id === watching} />
            ))}
          </View>
        </Block>
      ))}
    </ScrollView>
  );
}

function Fixture({ match, first, watching }: { match: MatchSummary; first: boolean; watching: boolean }) {
  const watch = () => {
    router.navigate('/');
    pickMatch(match.id);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: watching }}
      onPress={watch}
      style={({ pressed }) => [styles.fixture, !first && styles.ruled, pressed && styles.pressed]}
    >
      <View style={styles.words}>
        <Text kind="note">{heading(match)}</Text>
        {sides(match).map(({ name, line }) => (
          <View key={name} style={styles.side}>
            <Text kind="h2" style={styles.name}>
              {name}
            </Text>
            {line && (
              <Text style={styles.score}>
                {line.runs}/{line.wickets} <Text style={styles.overs}>({line.overs})</Text>
              </Text>
            )}
          </View>
        ))}
        <View style={styles.foot}>
          <Text kind="label" style={styles.standing}>
            {standing(match)}
          </Text>
          {watching && (
            <View style={styles.here}>
              <Text kind="label">Watching</Text>
            </View>
          )}
        </View>
      </View>
      <View style={styles.arrow} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  notice: { gap: space.xs, padding: space.md, paddingTop: space.lg },
  again: { marginTop: space.sm },
  quiet: { color: color.muted },
  page: { paddingVertical: space.md, paddingBottom: space.xl * 2 },
  top: { gap: space.xs, paddingHorizontal: space.md },
  list: { borderTopWidth: BAR, borderBottomWidth: BAR, borderColor: color.rule2 },
  fixture: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginHorizontal: -space.md, paddingHorizontal: space.md, paddingVertical: space.md },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  pressed: { backgroundColor: color.paper2 },
  words: { flex: 1, gap: space.xs },
  side: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.md },
  name: { flexShrink: 1 },
  score: { ...font.figure, ...type.lg, color: color.ink },
  overs: { ...font.figure, ...type.sm, color: color.muted },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 29 },
  standing: { flexShrink: 1 },
  here: { paddingHorizontal: space.xs, paddingVertical: space.xxs, backgroundColor: color.accent },
  arrow: { width: 9, height: 9, borderColor: color.ink, borderTopWidth: 2, borderRightWidth: 2, transform: [{ rotate: '45deg' }] },
});
