import { Pressable, StyleSheet, View } from 'react-native';
import { BAR, color, font, RADIUS, space, type } from '../theme.ts';
import { Text } from './Text.tsx';

interface Props<T extends string> {
  label: string;
  options: readonly (readonly [value: T, title: string, spoken?: string])[];
  value: T | null;
  onChange: (value: T) => void;
  /** The titles are figures, not words. */
  figures?: boolean;
}

/** A few choices next to each other, of which one can be picked. */
export function Segments<T extends string>({ label, options, value, onChange, figures = false }: Props<T>) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.row}>
      {options.map(([id, title, spoken]) => {
        const on = id === value;
        return (
          <Pressable
            key={id}
            accessibilityRole="radio"
            accessibilityLabel={spoken ?? title}
            accessibilityState={{ checked: on }}
            onPress={() => onChange(id)}
            style={({ pressed }) => [styles.option, pressed && styles.pressed, on && styles.on]}
          >
            <Text kind="strong" maxFontSizeMultiplier={1.5} style={[figures && styles.figure, on && styles.onText]}>
              {title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.xs },
  option: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 56, paddingHorizontal: space.xxs, borderWidth: BAR, borderColor: color.ink, borderRadius: RADIUS },
  pressed: { backgroundColor: color.paper2 },
  on: { backgroundColor: color.ink },
  onText: { color: color.paper },
  figure: { ...font.figure, ...type.lg },
});
