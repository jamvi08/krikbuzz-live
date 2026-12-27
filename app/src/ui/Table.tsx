import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { BAR, color, HAIR, space } from '../theme.ts';
import { Text } from './Text.tsx';

/** A heading over each column of figures: how it is written, how it is said, and how wide it is. */
export type Column = readonly [short: string, spoken: string, width: number];

/** Columns grow with the text size of the phone. */
const useWidth = () => {
  const { fontScale } = useWindowDimensions();
  return (width: number) => width * Math.min(fontScale, 1.6);
};

export function Table({ first, columns, children }: { first: string; columns: readonly Column[]; children: ReactNode }) {
  const wide = useWidth();
  return (
    <View style={styles.table}>
      <View style={styles.head}>
        <Text kind="label" style={styles.name}>
          {first}
        </Text>
        {columns.map(([short, spoken, width]) => (
          <Text key={short} kind="label" accessibilityLabel={spoken} style={[styles.headCell, { width: wide(width) }]} maxFontSizeMultiplier={1.6}>
            {short}
          </Text>
        ))}
      </View>
      {children}
    </View>
  );
}

interface RowProps {
  name: string;
  /** Under the name. */
  small?: string;
  /** Said after the name by a screen reader. */
  spoken?: string;
  columns: readonly Column[];
  values: readonly (string | number)[];
  first?: boolean;
}

/** "Waiting", where there is no figure yet. */
const isWord = (value: string | number | undefined) => typeof value === 'string' && /^[A-Z]/.test(value);

export function TableRow({ name, small, spoken = '', columns, values, first = false }: RowProps) {
  const wide = useWidth();
  const label = `${name}${spoken}${small ? `, ${small}` : ''}. ${columns.map(([, word], i) => `${word} ${values[i]}`).join(', ')}`;
  return (
    <View style={[styles.row, !first && styles.ruled]} accessible accessibilityLabel={label}>
      <View style={styles.name}>
        <Text kind="strong">{name}</Text>
        {small !== undefined && <Text kind="note">{small}</Text>}
      </View>
      {columns.map(([short, , width], i) => (
        <Text key={short} kind={isWord(values[i]) ? 'label' : 'figure'} style={[styles.cell, isWord(values[i]) && styles.word, { width: wide(width) }]} maxFontSizeMultiplier={1.6}>
          {values[i]}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  table: { borderBottomWidth: BAR, borderColor: color.rule2 },
  head: { flexDirection: 'row', paddingVertical: space.xs, borderBottomWidth: BAR, borderColor: color.rule2 },
  headCell: { color: color.muted, textAlign: 'right' },
  name: { flex: 1, color: color.muted },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: space.sm },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  cell: { textAlign: 'right' },
  word: { color: color.muted, lineHeight: 24 },
});
