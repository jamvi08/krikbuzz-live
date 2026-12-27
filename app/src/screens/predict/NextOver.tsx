import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { BUCKETS, bucketOf, nextOver, overName, sameOver, whenItStarts, type Bucket } from '@web/predictions.ts';
import { currentInnings } from '@web/scoring.ts';
import type { OverId } from '@web/types.ts';
import { useAccount } from '@/account/account.ts';
import type { ApiError } from '@/account/session.ts';
import { useBoard } from '@/live/match.ts';
import { picks, usePicks } from '@/predict/mine.ts';
import { BAR, color, font, RADIUS, space, type } from '@/theme.ts';
import { SignInFirst } from '@/ui/SignInFirst.tsx';
import { Text } from '@/ui/Text.tsx';
import { GamePage } from './GamePage.tsx';
import { Run } from './Run.tsx';
import { Leaderboard, YourPicks } from './Tables.tsx';

/** The game about the runs of the next over. */
export function NextOver() {
  const over = useBoard(({ match, state, play }) => nextOver(match!, state!, play));
  const signedIn = useAccount().user !== null;
  return (
    <GamePage>
      <View style={styles.top}>
        <Text kind="h1">Predict the next over</Text>
        <Text style={styles.lede}>Score 10 points for the right range and 3 for the one beside it.</Text>
        {signedIn && <Run />}
        {over ? (
          <Pick over={over} />
        ) : (
          <Text kind="strong" style={styles.none}>
            There is no over left to predict in this match.
          </Text>
        )}
      </View>
      {signedIn && <YourPicks />}
      <Leaderboard />
    </GamePage>
  );
}

/** The pick for the next over, or the three ways to make it. */
function Pick({ over }: { over: OverId }) {
  const { name, starts } = useBoard(({ match, state, play }) => {
    const next = nextOver(match!, state!, play);
    return next ? { name: overName(next, state!), starts: whenItStarts(state!, next) } : { name: '', starts: '' };
  });
  const saved = usePicks().mine?.predictions.find((p) => sameOver(p, over));
  if (saved) {
    return (
      <View style={styles.picked} accessible accessibilityLiveRegion="polite">
        <Text>
          You picked <Text style={styles.strong}>{saved.bucket}</Text> for {name}.
        </Text>
        <Text kind="note">You can predict again {starts}</Text>
      </View>
    );
  }
  return <Ways over={over} name={name} starts={starts} />;
}

const TIMES = ['not yet', 'came once', 'came twice'];

function Ways({ over, name, starts }: { over: OverId; name: string; starts: string }) {
  const signedIn = useAccount().user !== null;
  const [busy, setBusy] = useState<Bucket | null>(null);
  const [error, setError] = useState('');
  const sending = useRef(false);
  // How often each range came in this innings, in the order of the ranges. Nothing before the first over.
  const came = useBoard(({ state }) => {
    const { done, overRuns } = currentInnings(state!);
    return done || !overRuns.length ? [] : BUCKETS.map(([bucket]) => overRuns.filter((runs) => bucketOf(runs) === bucket).length);
  });

  // What went wrong with one over says nothing about the next.
  const key = `${over.loop}.${over.innings}.${over.over}`;
  const [shown, setShown] = useState(key);
  if (shown !== key) {
    setShown(key);
    if (!busy) setError('');
  }

  const pick = async (choice: Bucket) => {
    if (!signedIn) return router.navigate('/account');
    if (sending.current) return;
    sending.current = true;
    setBusy(choice);
    setError('');
    try {
      await picks.save(over, choice);
    } catch (err) {
      setError((err as ApiError).message);
    }
    sending.current = false;
    setBusy(null);
  };
  return (
    <View style={styles.bet}>
      <View style={styles.line}>
        <Text kind="h2" style={styles.name}>
          Runs in {name}
        </Text>
        <Countdown />
      </View>
      <View style={styles.ways}>
        {BUCKETS.map(([bucket, spoken], i) => {
          const times = came[i];
          const small = times === undefined ? '' : (TIMES[times] ?? `came ${times} times`);
          return (
            <Pressable
              key={bucket}
              accessibilityRole="button"
              accessibilityLabel={small ? `${spoken}, ${small}` : spoken}
              accessibilityState={{ disabled: busy !== null, busy: busy === bucket }}
              onPress={() => void pick(bucket)}
              style={({ pressed }) => [styles.way, pressed && styles.pressed, busy === bucket && styles.busy]}
            >
              <Text style={styles.range} maxFontSizeMultiplier={1.4}>
                {bucket}
              </Text>
              {small !== '' && (
                <Text style={styles.came} maxFontSizeMultiplier={1.4}>
                  {small}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>
      <Text kind="note">Closes {starts} One tap saves it, and you can’t change it.</Text>
      <View accessibilityLiveRegion="assertive">{error !== '' && <Text style={styles.error}>{error}</Text>}</View>
      {!signedIn && <SignInFirst to="predict" style={styles.sign} />}
    </View>
  );
}

/** The six balls before the next over starts. The text says the same. */
function Countdown() {
  const bowled = useBoard(({ state }) => {
    const inn = currentInnings(state!);
    return inn.done || inn.over.number === inn.overRuns.length ? 6 : inn.balls % 6;
  });
  return (
    <View style={styles.countdown} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <View key={i} style={[styles.dot, i < bowled && styles.gone]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: space.md },
  lede: { marginTop: space.sm, color: color.muted },
  none: { marginTop: space.lg },
  picked: { gap: space.xs, marginTop: space.lg, padding: space.md, borderTopWidth: BAR, borderColor: color.rule2, backgroundColor: color.paper2 },
  strong: { ...font.figure },
  bet: { gap: space.sm, marginTop: space.lg },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  name: { flexShrink: 1 },
  countdown: { flexDirection: 'row', gap: space.xxs },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.accentDeep },
  gone: { backgroundColor: color.paper3 },
  ways: { flexDirection: 'row', gap: space.xs },
  way: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.xxs, minHeight: 84, padding: space.xxs, borderWidth: BAR, borderColor: color.ink, borderRadius: RADIUS },
  pressed: { backgroundColor: color.paper2 },
  busy: { backgroundColor: color.accent },
  range: { ...font.figure, ...type.xl, color: color.ink },
  came: { ...font.strong, ...type.sm, lineHeight: 18, color: color.muted, textAlign: 'center' },
  error: { ...font.strong, ...type.sm, color: color.error },
  sign: { marginTop: space.xs },
});
