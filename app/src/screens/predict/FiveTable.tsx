import { StyleSheet, View } from 'react-native';
import { number, signed, standing, type MyFive } from '@web/fives.ts';
import { plural, POINTS, surname } from '@web/scoring.ts';
import { useAccount } from '@/account/account.ts';
import { useBoard } from '@/live/match.ts';
import { color, HAIR, space } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Fold } from '@/ui/Fold.tsx';
import { Text } from '@/ui/Text.tsx';
import { Places, type Line } from './Places.tsx';

/** How the fans with a five stand, and what brings points. `me` is the five of whoever is signed in. */
export function Table({ me }: { me?: MyFive }) {
  const { user } = useAccount();
  const { table, loop, over } = useBoard(({ fives, state, play }) => ({ table: fives, loop: state!.loop, over: state!.result !== null || play?.phase === 'finished' }));
  const points = useBoard(({ state }) => (me ? number(standing(me, state!).mine) : ''), me);
  const current = table?.loop === loop ? table : null;
  const lines: Line[] = (current?.top ?? []).map(({ rank, userId, name, points, captain }) => ({ rank, userId, name, points: number(points), small: `captain ${surname(captain)}` }));
  if (user && me && me.rank > 0 && !lines.some(({ userId }) => userId === user.id)) {
    lines.push({ rank: me.rank, userId: user.id, name: user.name, points, small: `captain ${surname(me.captain)}` });
  }
  return (
    <>
      <Block title={over ? 'Final table' : 'This match'}>
        {!table ? (
          <View style={styles.skeleton} accessible accessibilityLabel="Loading the table" />
        ) : lines.length === 0 ? (
          <Text kind="note">Nobody has a five in this match yet. The first one takes the lead.</Text>
        ) : (
          <Places lines={lines} userId={user?.id} />
        )}
        {current !== null && current.count > 0 && (
          <Text kind="note" style={styles.note}>
            {plural(current.count, 'fan')} {over ? 'played this match.' : 'in this match. It moves with every ball.'}
          </Text>
        )}
        {table?.last && (
          <Text kind="note" style={styles.note}>
            {table.last.name} won the last match with {number(table.last.points)} points.
          </Text>
        )}
      </Block>
      <Rules />
    </>
  );
}

const RULES: [string, number][] = [
  ['Every run', 1],
  ['A four, on top of the runs', POINTS.four],
  ['A six, on top of the runs', POINTS.six],
  ['Reaching 50', POINTS.fifty],
  ['Reaching 100', POINTS.hundred],
  ['Out without a run', POINTS.duck],
  ['A wicket', POINTS.wicket],
  ['If it was bowled or lbw, on top', POINTS.direct],
  ['The third wicket, on top', POINTS.thirdWicket],
  ['A ball without a run', POINTS.dot],
  ['A whole over without a run', POINTS.maiden],
  ['A catch', POINTS.catch],
  ['A run out or stumping', POINTS.runOut],
];

function Rules() {
  return (
    <View style={styles.rules}>
      <Fold title="How points work" aside="">
        {RULES.map(([what, points], i) => (
          <View key={what} style={[styles.rule, i > 0 && styles.ruled]} accessible>
            <Text style={styles.what}>{what}</Text>
            <Text kind="figure">{signed(points)}</Text>
          </View>
        ))}
        <Text kind="note" style={styles.note}>
          The captain earns double, the vice-captain one and a half times. A five counts from the over after you pick it, so nobody can pick what has already happened.
        </Text>
      </Fold>
    </View>
  );
}

const styles = StyleSheet.create({
  skeleton: { height: 48, backgroundColor: color.paper2 },
  note: { marginTop: space.sm },
  rules: { marginTop: space.lg, marginHorizontal: space.md, borderBottomWidth: HAIR, borderColor: color.rule },
  rule: { flexDirection: 'row', gap: space.md, paddingVertical: space.xs },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  what: { flex: 1 },
});
