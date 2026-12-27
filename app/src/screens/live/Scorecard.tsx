import { oversText } from '@web/scoring.ts';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useBoard } from '@/live/match.ts';
import { batterRow, bowlerRow, teamName } from '@/live/read.ts';
import { color, HAIR, space, TOUCH } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Table } from '@/ui/Table.tsx';
import { Text } from '@/ui/Text.tsx';
import { Batting, BATTING, Bowling, BOWLING } from './Crease.tsx';

/** Both innings, folded in until the fan opens one. */
export function Scorecard() {
  const cards = useBoard((board) => board.state?.innings.map(({ number }) => `${board.state!.loop}.${number}`) ?? []);
  return (
    <Block title="Scorecard">
      <View style={styles.cards}>
        {cards.map((id, i) => (
          <Card key={id} which={i} />
        ))}
      </View>
    </Block>
  );
}

function Card({ which }: { which: number }) {
  const [open, setOpen] = useState(false);
  const { name, score } = useBoard((board) => {
    const inn = board.state?.innings[which];
    return inn ? { name: teamName(board, inn), score: `${inn.runs}/${inn.wickets} (${oversText(inn.balls)})` } : { name: '', score: '' };
  });
  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.summary, pressed && styles.pressed]}
      >
        <Text kind="strong" style={styles.name}>
          {name}
        </Text>
        <Text kind="figure">{score}</Text>
        <View style={[styles.arrow, open && styles.up]} />
      </Pressable>
      {open && <Details which={which} />}
    </View>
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
    <View style={styles.details}>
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
  card: { borderTopWidth: HAIR, borderColor: color.rule },
  summary: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: TOUCH },
  pressed: { backgroundColor: color.paper2 },
  name: { flex: 1 },
  arrow: { width: 9, height: 9, marginTop: -4, marginRight: space.xxs, borderColor: color.ink, borderRightWidth: 2, borderBottomWidth: 2, transform: [{ rotate: '45deg' }] },
  up: { marginTop: 4, transform: [{ rotate: '225deg' }] },
  details: { paddingBottom: space.lg },
  extras: { marginVertical: space.sm },
});
