import { StyleSheet, View } from 'react-native';
import Animated, { Keyframe } from 'react-native-reanimated';
import { RIVAL, signed, timesOf, type Five, type MyFive } from '@web/fives.ts';
import { useBoard } from '@/live/match.ts';
import { ROLES } from '@/live/teams.ts';
import { member } from '@/predict/fives.ts';
import { useFives } from '@/predict/mine.ts';
import { BAR, color, font, HAIR, RADIUS, space, type } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Fold } from '@/ui/Fold.tsx';
import { Text } from '@/ui/Text.tsx';

/** The five, what they just did, and the computer's five. `live`: they are playing now. */
export function Squad({ five, live }: { five: MyFive; live: boolean }) {
  return (
    <>
      <View style={styles.part}>
        <Members five={five} of={five} live={live} />
      </View>
      {live && <Gains />}
      <View style={styles.part}>
        <Fold title={`${RIVAL}’s five`} aside="">
          <Members five={five} of={five.rival} live={false} />
          <Text kind="note" style={styles.note}>
            {RIVAL} is a computer player. It picks a new five against every fan, and its points count from the same over as yours.
          </Text>
        </Fold>
      </View>
    </>
  );
}

function Members({ five, of, live }: { five: MyFive; of: Five; live: boolean }) {
  return (
    <View style={styles.list}>
      {of.players.map((name, i) => (
        <Member key={name} five={five} of={of} name={name} live={live} first={i === 0} />
      ))}
    </View>
  );
}

function Member({ five, of, name, live, first }: { five: MyFive; of: Five; name: string; live: boolean; first: boolean }) {
  const { small, busy, points } = useBoard((board) => member(five, of, name, board, ROLES), five);
  const gain = useFives(({ latest }) => (live ? (latest.find(({ player }) => player === name) ?? null) : null), live);
  const times = timesOf(of, name);
  const leads = times === 2 ? 'captain, double points, ' : times === 1.5 ? 'vice-captain, one and a half times the points, ' : '';
  return (
    <View style={[styles.member, !first && styles.ruled]} accessible accessibilityLabel={`${name}, ${leads}${small}${points && `, ${points} points`}`}>
      <View style={styles.who}>
        <View style={styles.line}>
          <Text kind="strong" style={styles.name}>
            {name}
          </Text>
          {times > 1 && (
            <View style={styles.mark}>
              <Text style={styles.markText} maxFontSizeMultiplier={1.4}>
                {times === 2 ? 'C' : 'VC'}
              </Text>
            </View>
          )}
        </View>
        <View style={styles.line}>
          {busy && <View style={styles.dot} />}
          <Text kind="note" style={[styles.name, busy && styles.ink]}>
            {small}
          </Text>
        </View>
      </View>
      {gain && (
        <Animated.View key={gain.seq} entering={POP} style={styles.pop}>
          <Text kind="figure">{signed(gain.points)}</Text>
        </Animated.View>
      )}
      {points !== '' && <Text style={styles.points}>{points}</Text>}
    </View>
  );
}

const POP = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 14 }, { scale: 0.6 }] },
  14: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1.12 }] },
  24: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
  80: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
  100: { opacity: 0, transform: [{ translateY: -10 }, { scale: 1 }] },
}).duration(2200);

function Gains() {
  const gains = useFives((view) => view.gains);
  if (!gains.length) return null;
  return (
    <Block title="What they just did">
      {gains.map(({ seq, player, points, why }, i) => (
        <View key={`${seq}.${player}`} style={[styles.gain, i > 0 && styles.ruled]} accessible>
          <Text kind="figure" style={[styles.gained, points < 0 && styles.bad]}>
            {signed(points)}
          </Text>
          <Text style={styles.name}>
            {player}, {why}
          </Text>
        </View>
      ))}
    </Block>
  );
}

const styles = StyleSheet.create({
  part: { marginTop: space.lg, paddingHorizontal: space.md },
  list: { borderTopWidth: BAR, borderBottomWidth: BAR, borderColor: color.rule2 },
  member: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 60, paddingVertical: space.xs },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  who: { flex: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  name: { flexShrink: 1 },
  ink: { color: color.ink },
  mark: { paddingHorizontal: 6, borderRadius: RADIUS, backgroundColor: color.ink },
  markText: { ...font.figure, fontSize: 12, lineHeight: 18, color: color.paper },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.accentDeep },
  pop: { paddingHorizontal: space.xs, paddingVertical: 2, borderRadius: RADIUS, backgroundColor: color.accent },
  points: { ...font.figure, ...type.xl, minWidth: 56, textAlign: 'right', color: color.ink },
  note: { marginTop: space.sm },
  gain: { flexDirection: 'row', gap: space.xs, paddingVertical: space.xs },
  gained: { minWidth: 60 },
  bad: { color: color.error },
});
