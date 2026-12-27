import type { Standing } from '@web/types.ts';
import { StyleSheet, View } from 'react-native';
import { useAccount } from '@/account/account.ts';
import { useBoard } from '@/live/match.ts';
import { picks, usePicks } from '@/predict/mine.ts';
import { outcome, whichInnings, type Prediction } from '@/predict/picks.ts';
import { BAR, color, HAIR, space } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Button } from '@/ui/Button.tsx';
import { Table, TableRow, type Column } from '@/ui/Table.tsx';
import { Text } from '@/ui/Text.tsx';

const SHOWN = 5;
const PICKS: readonly Column[] = [['Pick', 'pick', 56], ['Runs', 'runs', 52], ['Points', 'points', 84]];

export function YourPicks() {
  const { mine, failed } = usePicks();
  return (
    <Block title="Your predictions">
      {mine === null ? (
        failed ? (
          <View style={styles.failed}>
            <Text kind="note">We could not load your predictions.</Text>
            <Button title="Try again" onPress={picks.reload} />
          </View>
        ) : (
          <View style={styles.skeleton} />
        )
      ) : mine.predictions.length === 0 ? (
        <Text kind="note">None yet. Your picks and points will show here.</Text>
      ) : (
        <Table first="Over" columns={PICKS}>
          {mine.predictions.slice(0, SHOWN).map((p, i) => (
            <Pick key={`${p.loop}.${p.innings}.${p.over}.${p.points}`} pick={p} first={i === 0} />
          ))}
        </Table>
      )}
    </Block>
  );
}

function Pick({ pick, first }: { pick: Prediction; first: boolean }) {
  const { runs, points, small } = useBoard(({ state }) => ({ ...outcome(pick, state!), small: whichInnings(pick, state!) }));
  return <TableRow first={first} name={String(pick.over)} small={small} columns={PICKS} values={[pick.bucket, runs, points]} />;
}

export function Leaderboard() {
  const top = useBoard((board) => board.leaderboard);
  const { user } = useAccount();
  const me = usePicks().mine?.standing ?? null;
  const listed = top?.some(({ userId }) => userId === user?.id);
  return (
    <Block title="Leaderboard">
      {top === null ? (
        <View accessible accessibilityLabel="Loading the leaderboard">
          <View style={styles.skeleton} />
          <View style={styles.skeleton} />
        </View>
      ) : top.length === 0 && !me ? (
        <Text kind="note">Nobody has predicted yet. The first pick takes the lead.</Text>
      ) : (
        <>
          <View style={styles.board}>
            <View style={styles.head} importantForAccessibility="no-hide-descendants">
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
            {top.map((line, i) => (
              <Place key={line.userId} line={line} you={line.userId === user?.id} first={i === 0} />
            ))}
            {me && !listed && <Place line={me} you first={top.length === 0} />}
          </View>
          <Text kind="note" style={styles.note}>
            Updates after every over.
          </Text>
        </>
      )}
    </Block>
  );
}

function Place({ line, you, first }: { line: Standing; you: boolean; first: boolean }) {
  return (
    <View style={[styles.place, !first && styles.ruled, you && styles.you]} accessible accessibilityLabel={`Rank ${line.rank}, ${line.name}${you ? ', you' : ''}, ${line.points} points`}>
      <Text kind="figure" style={styles.rank}>
        {line.rank}
      </Text>
      <View style={styles.fan}>
        <Text kind="strong">{line.name}</Text>
        {you && <Text kind="note">You</Text>}
      </View>
      <View style={you && styles.points}>
        <Text kind="figure">{line.points}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  failed: { gap: space.sm },
  skeleton: { height: 48, marginBottom: space.sm, backgroundColor: color.paper2 },
  board: { borderBottomWidth: BAR, borderColor: color.rule2 },
  head: { flexDirection: 'row', paddingHorizontal: space.sm, paddingVertical: space.xs, borderBottomWidth: BAR, borderColor: color.rule2 },
  quiet: { color: color.muted },
  rank: { minWidth: 52 },
  fan: { flex: 1 },
  place: { flexDirection: 'row', alignItems: 'flex-start', padding: space.sm },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  you: { backgroundColor: color.paper2 },
  points: { marginRight: -space.xs, paddingHorizontal: space.xs, backgroundColor: color.accent },
  note: { marginTop: space.sm },
});
