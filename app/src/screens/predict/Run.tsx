import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import { BUCKETS, bucketOf, lastOver, sameOver, soFar, streak, type Bucket } from '@web/predictions.ts';
import { currentInnings, plural } from '@web/scoring.ts';
import { useBoard } from '@/live/match.ts';
import { usePicks } from '@/predict/mine.ts';
import { color, font, RADIUS, space, type } from '@/theme.ts';
import { Text } from '@/ui/Text.tsx';

const VERDICTS: Record<number, string> = { 10: 'Spot on', 3: 'So close', 0: 'Missed it' };
const SHOWN = 5;

/** The pick whose over is being bowled, and how the last ones went. */
export function Run() {
  const { mine } = usePicks();
  const predictions = mine?.predictions ?? [];
  const under = useBoard(({ state }) => predictions.find((p) => p.points === null && sameOver(p, lastOver(state!)))?.bucket ?? null, mine);
  const loop = useBoard(({ state }) => state!.loop);
  const scored = predictions.filter((p) => p.points !== null && p.runs !== null && p.loop >= loop - 1).slice(0, SHOWN);
  const [last] = scored;
  const right = streak(predictions);
  if (!under && !last) return null;
  return (
    <View style={styles.run}>
      {under && <Meter bucket={under} />}
      {last && (
        <View style={styles.last}>
          <Animated.View key={`${last.loop}.${last.innings}.${last.over}`} entering={FadeInDown.duration(420)} style={[styles.verdict, last.points === 10 && styles.won]} accessible>
            <Text kind="h2">{VERDICTS[last.points!]}</Text>
            <Text style={styles.brought}>
              {plural(last.runs!, 'run')} in over {last.over}
            </Text>
            <Text style={styles.points}>+{last.points}</Text>
          </Animated.View>
          <View style={styles.chips}>
            <View style={styles.row} accessible accessibilityLabel={`Points for your last picks, the newest first: ${scored.map((p) => p.points).join(', ')}`}>
              {scored.toReversed().map((p) => (
                <View key={`${p.loop}.${p.innings}.${p.over}`} style={[styles.chip, p.points === 3 && styles.close, p.points === 10 && styles.right]}>
                  <Text style={[styles.chipText, p.points === 3 && styles.closeText, p.points === 10 && styles.rightText]} maxFontSizeMultiplier={1.4}>
                    {p.points}
                  </Text>
                </View>
              ))}
            </View>
            {right > 1 && <Text kind="strong">{right} right in a row</Text>}
          </View>
        </View>
      )}
    </View>
  );
}

/** How much of the bar each range gets: as many parts as runs, up to 16. */
const PARTS: Record<Bucket, number> = { '0-5': 6, '6-10': 5, '11+': 5 };

/** The runs of this over on the way to the range they picked. */
function Meter({ bucket }: { bucket: Bucket }) {
  const { over, runs, left } = useBoard(({ state }) => {
    const inn = currentInnings(state!);
    return { over: inn.over.number, runs: inn.over.runs, left: 6 - (inn.balls % 6) };
  });
  return (
    <View style={styles.meter} accessible>
      <Text style={styles.paper}>
        Over {over} is on, and you said <Text style={[styles.paper, styles.figure]}>{bucket}</Text>
      </Text>
      <View style={styles.zones} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {BUCKETS.map(([range]) => {
          const [picked, on] = [range === bucket, range === bucketOf(runs)];
          return (
            <View key={range} style={[styles.zone, { flex: PARTS[range] }, picked && styles.zonePicked, picked && on && styles.zoneHit]}>
              <Text style={[styles.zoneText, picked && styles.paper, picked && on && styles.hitText]} maxFontSizeMultiplier={1.4}>
                {range}
              </Text>
            </View>
          );
        })}
        <Animated.View layout={LinearTransition.duration(420)} style={[styles.needle, { left: `${(Math.min(runs, 15.5) / 16) * 100}%` }]} />
      </View>
      <Text kind="note" style={styles.paper}>
        <Text style={[styles.paper, styles.figure, styles.small]}>{plural(runs, 'run')}</Text> so far, {plural(left, 'ball')} left. {soFar(bucket, runs)}.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  run: { gap: space.md, marginTop: space.lg },
  meter: { padding: space.md, backgroundColor: color.ink },
  paper: { color: color.paper },
  figure: { ...font.figure },
  small: { ...type.sm },
  zones: { flexDirection: 'row', gap: 2, marginTop: space.md, marginBottom: space.sm },
  zone: { alignItems: 'center', justifyContent: 'center', minHeight: 36, backgroundColor: color.rule2 },
  zonePicked: { borderWidth: 2, borderColor: color.accent },
  zoneHit: { backgroundColor: color.accent },
  zoneText: { ...font.figure, ...type.sm, color: color.onInk2 },
  hitText: { color: color.ink },
  needle: { position: 'absolute', top: -8, bottom: -8, width: 8, marginLeft: -2, borderWidth: 2, borderColor: color.ink, borderRadius: 4, backgroundColor: color.paper },
  last: { gap: space.xs },
  verdict: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 48, paddingHorizontal: space.md, paddingVertical: space.xs, backgroundColor: color.paper2 },
  won: { backgroundColor: color.accent },
  brought: { flex: 1 },
  points: { ...font.figure, ...type.lg, color: color.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.md, rowGap: space.xs },
  row: { flexDirection: 'row', gap: space.xxs },
  chip: { alignItems: 'center', justifyContent: 'center', minWidth: 32, minHeight: 28, borderWidth: 2, borderColor: color.paper3, borderRadius: RADIUS, backgroundColor: color.paper3 },
  close: { borderColor: color.ink, backgroundColor: color.paper },
  right: { borderColor: color.ink, backgroundColor: color.ink },
  chipText: { ...font.figure, ...type.sm, color: color.muted },
  closeText: { color: color.ink },
  rightText: { color: color.paper },
});
