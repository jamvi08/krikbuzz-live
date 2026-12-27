import { plural, symbolName } from '@web/scoring.ts';
import { StyleSheet, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { useBoard } from '@/live/match.ts';
import { atTheCrease, bowling, innings, type BatterRow, type BowlerRow } from '@/live/read.ts';
import { color, space } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Chip } from '@/ui/Chip.tsx';
import { Table, TableRow, type Column } from '@/ui/Table.tsx';
import { Text } from '@/ui/Text.tsx';

export const BATTING: readonly Column[] = [['R', 'runs', 38], ['B', 'balls', 38], ['4s', 'fours', 32], ['6s', 'sixes', 32], ['SR', 'strike rate', 60]];
export const BOWLING: readonly Column[] = [['O', 'overs', 44], ['M', 'maidens', 28], ['R', 'runs', 38], ['W', 'wickets', 30], ['Econ', 'economy', 60]];

/** The balls of the over in progress. */
export function ThisOver() {
  const number = useBoard((board) => innings(board)?.over.number || 1);
  const freeHit = useBoard((board) => {
    const inn = innings(board);
    return inn !== null && inn.freeHit && !inn.done;
  });
  return (
    <Block title={`Over ${number}`}>
      <Balls />
      {freeHit && (
        <View style={styles.freeHit}>
          <Text kind="label">Free hit next</Text>
        </View>
      )}
    </Block>
  );
}

function Balls() {
  const symbols = useBoard((board) => innings(board)?.over.balls ?? []);
  const over = useBoard((board) => `${board.state?.loop}.${innings(board)?.number}.${innings(board)?.over.number}`);
  return (
    <View style={styles.over}>
      {symbols.map((symbol, i) => (
        <Animated.View key={`${over}.${i}`} entering={ZoomIn.duration(220)}>
          <Chip symbol={symbol} label={symbolName(symbol)} />
        </Animated.View>
      ))}
    </View>
  );
}

const strikers = [atTheCrease(0), atTheCrease(1)] as const;

export function AtTheCrease() {
  return (
    <Block title="At the crease">
      <Table first="Batter" columns={BATTING}>
        <Striker place={0} />
        <Striker place={1} />
      </Table>
      <View style={styles.bowler}>
        <Table first="Bowler" columns={BOWLING}>
          <Bowler />
        </Table>
      </View>
      <Partnership />
    </Block>
  );
}

function Striker({ place }: { place: 0 | 1 }) {
  const row = useBoard(strikers[place]);
  return row && <Batting row={row} first={place === 0} />;
}

function Bowler() {
  const row = useBoard(bowling);
  return row && <Bowling row={row} first />;
}

export function Batting({ row, first, how = false }: { row: BatterRow; first: boolean; how?: boolean }) {
  return (
    <TableRow
      first={first}
      name={row.strike ? `${row.name}*` : row.name}
      spoken={row.strike ? ', on strike' : ''}
      small={how ? row.how : undefined}
      columns={BATTING}
      values={[row.runs, row.balls, row.fours, row.sixes, row.rate]}
    />
  );
}

export function Bowling({ row, first }: { row: BowlerRow; first: boolean }) {
  return <TableRow first={first} name={row.name} columns={BOWLING} values={[row.overs, row.maidens, row.runs, row.wickets, row.economy]} />;
}

function Partnership() {
  const text = useBoard((board) => {
    const stand = innings(board)?.partnership;
    return stand ? `Partnership ${stand.runs} from ${plural(stand.balls, 'ball')}` : '';
  });
  return (
    <Text kind="note" style={styles.note}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  over: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, minHeight: 36 },
  freeHit: { alignSelf: 'flex-start', marginTop: space.sm, paddingHorizontal: space.xs, paddingVertical: space.xxs, backgroundColor: color.accent },
  bowler: { marginTop: space.md },
  note: { marginTop: space.sm },
});
