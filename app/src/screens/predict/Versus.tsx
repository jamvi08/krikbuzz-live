import { useEffect } from 'react';
import { Share as Phone, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, Keyframe, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { number, RIVAL, type Five, type MyFive } from '@web/fives.ts';
import { API } from '@/config.ts';
import { match, useBoard } from '@/live/match.ts';
import { duel, type Phase } from '@/predict/fives.ts';
import { color, font, space, type } from '@/theme.ts';
import { Button } from '@/ui/Button.tsx';
import { Link } from '@/ui/Link.tsx';
import { Text } from '@/ui/Text.tsx';
import { useTask } from '@/ui/useTask.ts';

const BUMP = new Keyframe({ 0: { transform: [{ scale: 1.18 }] }, 100: { transform: [{ scale: 1 }] } }).duration(420);

/** You against the computer. */
export function Versus({ five, phase }: { five: MyFive; phase: Phase }) {
  const { mine, rival, share, line, place, won } = useBoard(({ state }) => duel(five, phase, state!), five);
  return (
    <View style={styles.band}>
      <Text kind="h1" style={styles.paper}>
        {phase === 'done' ? 'How it ended' : 'My Five'}
      </Text>
      <View style={styles.sides}>
        <View accessible>
          <Text kind="label" style={styles.pale}>
            You
          </Text>
          <Animated.View key={mine} entering={BUMP} style={styles.mine}>
            <Text style={styles.score} maxFontSizeMultiplier={1.4}>
              {mine}
            </Text>
          </Animated.View>
        </View>
        <View accessible style={styles.right}>
          <Text kind="label" style={styles.pale}>
            {RIVAL}
          </Text>
          <Text style={styles.score} maxFontSizeMultiplier={1.4}>
            {rival}
          </Text>
        </View>
      </View>
      <Bar share={share} />
      <Animated.View key={phase} entering={won ? FadeInDown.duration(420) : undefined} style={[styles.line, won && styles.won]}>
        <Text style={[styles.lineText, won && styles.wonText]}>{line}</Text>
      </Animated.View>
      {place !== '' && <Text style={styles.pale}>{place}</Text>}
    </View>
  );
}

/** How much of the points of both are yours. */
function Bar({ share }: { share: number }) {
  const part = useSharedValue(share);
  useEffect(() => part.set(withTiming(share, { duration: 420 })), [part, share]);
  const moving = useAnimatedStyle(() => ({ transform: [{ scaleX: part.get() }] }));
  return (
    <View style={styles.bar}>
      <Animated.View style={[styles.part, moving]} />
    </View>
  );
}

interface AgainProps {
  five: Five;
  over: boolean;
  onAgain: (five: Five) => Promise<void>;
  onNew: () => void;
}

/** One tap into the next match. */
export function Again({ five, over, onAgain, onNew }: AgainProps) {
  const { busy, error, run } = useTask();
  const { players, captain, vice } = five;
  return (
    <View style={styles.again}>
      <Text>{over ? 'Ready for another one?' : 'The next match is close. Be there from ball one.'}</Text>
      <View style={styles.ways}>
        <Button primary title="Same five again" busy={busy} onPress={() => void run(() => onAgain({ players, captain, vice }))} />
        <Button title="Pick a new five" onPress={onNew} />
      </View>
      <View accessibilityLiveRegion="assertive">{error !== '' && <Text style={styles.error}>{error}</Text>}</View>
    </View>
  );
}

export function Share({ five }: { five: MyFive }) {
  const title = useBoard((board) => board.match!.title);
  const share = () => {
    const link = `${API}/?match=${encodeURIComponent(match.getBoard().id)}#predict/five`;
    void Phone.share({ message: `My Five scored ${number(five.points)} points in ${title}. Can you beat me? ${link}` }).catch(() => {});
  };
  return (
    <View style={styles.share}>
      <Link title="Challenge a friend" onPress={share} />
    </View>
  );
}

const styles = StyleSheet.create({
  band: { paddingHorizontal: space.md, paddingVertical: space.lg, backgroundColor: color.ink },
  paper: { color: color.paper },
  pale: { color: color.onInk2 },
  sides: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.md },
  mine: { transformOrigin: 'left' },
  right: { alignItems: 'flex-end' },
  score: { ...font.display, fontSize: 54, lineHeight: 56, color: color.paper, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  bar: { height: 10, marginTop: space.sm, backgroundColor: color.rule2 },
  part: { width: '100%', height: 10, transformOrigin: 'left', backgroundColor: color.accent },
  line: { alignSelf: 'flex-start', marginTop: space.md },
  lineText: { ...font.strong, ...type.lg, color: color.paper },
  won: { paddingHorizontal: space.xs, paddingVertical: space.xxs, backgroundColor: color.accent },
  wonText: { color: color.ink },
  again: { gap: space.sm, marginTop: space.lg, paddingHorizontal: space.md },
  ways: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  error: { ...font.strong, ...type.sm, color: color.error },
  share: { marginTop: space.sm, paddingHorizontal: space.md },
});
