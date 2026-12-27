import type { Prediction } from '@web/predictions.ts';
import { StyleSheet, View } from 'react-native';
import { useAccount } from '@/account/account.ts';
import { useBoard } from '@/live/match.ts';
import { picks, usePicks } from '@/predict/mine.ts';
import { outcome, whichInnings } from '@/predict/picks.ts';
import { color, space } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Button } from '@/ui/Button.tsx';
import { Table, TableRow, type Column } from '@/ui/Table.tsx';
import { Text } from '@/ui/Text.tsx';
import { Places } from './Places.tsx';

const SHOWN = 5;
const PICKS: readonly Column[] = [['Pick', 'pick', 44], ['Runs', 'runs', 44], ['Points', 'points', 84]];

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
          <Places lines={me && !listed ? [...top, me] : top} userId={user?.id} />
          <Text kind="note" style={styles.note}>
            Updates after every over.
          </Text>
        </>
      )}
    </Block>
  );
}

const styles = StyleSheet.create({
  failed: { gap: space.sm },
  skeleton: { height: 48, marginBottom: space.sm, backgroundColor: color.paper2 },
  note: { marginTop: space.sm },
});
