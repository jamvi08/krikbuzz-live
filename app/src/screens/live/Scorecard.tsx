import { oversText } from '@web/scoring.ts';
import { StyleSheet, View } from 'react-native';
import { useBoard } from '@/live/match.ts';
import { batterRow, bowlerRow, teamName } from '@/live/read.ts';
import { color, HAIR, space } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Fold } from '@/ui/Fold.tsx';
import { Table } from '@/ui/Table.tsx';
import { Text } from '@/ui/Text.tsx';
import { Batting, BATTING, Bowling, BOWLING } from './Crease.tsx';

/** Both innings, folded in until the fan opens one. After the match they are what one comes for. */
export function Scorecard({ open }: { open: boolean }) {
  const cards = useBoard((board) => board.state?.innings.map(({ number }) => `${board.state!.loop}.${number}`) ?? []);
  return (
    <Block title="Scorecard">
      <View style={styles.cards}>
        {cards.map((id, i) => (
          <Card key={`${id}.${open}`} which={i} unfolded={open} />
        ))}
      </View>
    </Block>
  );
}

function Card({ which, unfolded }: { which: number; unfolded: boolean }) {
  const { name, score } = useBoard((board) => {
    const inn = board.state?.innings[which];
    return inn ? { name: teamName(board, inn), score: `${inn.runs}/${inn.wickets} (${oversText(inn.balls)})` } : { name: '', score: '' };
  });
  return (
    <Fold title={name} aside={score} unfolded={unfolded}>
      <Details which={which} />
    </Fold>
  );
}

function Details({ which }: { which: number }) {
  const batters = useBoard((board) => board.state?.innings[which]?.batters.length ?? 0);
  const bowlers = useBoard((board) => board.state?.innings[which]?.bowlers.length ?? 0);
  const extras = useBoard((board) => {
    const { wide, noball, bye, legbye } = board.state?.innings[which]?.extras ?? { wide: 0, noball: 0, bye: 0, legbye: 0 };
    return `Extras ${wide + noball + bye + legbye}: wides ${wide}, no-balls ${noball}, byes ${bye}, leg-byes ${legbye}`;
  });
  return (
    <View>
      <Table first="Batter" columns={BATTING}>
        {Array.from({ length: batters }, (_, i) => (
          <Batter key={i} which={which} place={i} />
        ))}
      </Table>
      <Text kind="note" style={styles.extras}>
        {extras}
      </Text>
      <Table first="Bowler" columns={BOWLING}>
        {Array.from({ length: bowlers }, (_, i) => (
          <Bowler key={i} which={which} place={i} />
        ))}
      </Table>
    </View>
  );
}

function Batter({ which, place }: { which: number; place: number }) {
  const row = useBoard((board) => {
    const inn = board.state?.innings[which];
    return batterRow(inn, inn?.batters[place]);
  });
  return row && <Batting row={row} first={place === 0} how />;
}

function Bowler({ which, place }: { which: number; place: number }) {
  const row = useBoard((board) => bowlerRow(board.state?.innings[which]?.bowlers[place]));
  return row && <Bowling row={row} first={place === 0} />;
}

const styles = StyleSheet.create({
  cards: { borderBottomWidth: HAIR, borderColor: color.rule },
  extras: { marginVertical: space.sm },
});
