import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { number } from '@web/fives.ts';
import { game, usePointsNow, type Game } from '@/predict/mine.ts';
import { BAR, color, font, RADIUS, space, TOUCH, type } from '@/theme.ts';
import { Text } from '@/ui/Text.tsx';

interface Props {
  /** Another step starts at the top. */
  step?: string;
  children: ReactNode;
  /** Stays above the tabs while the page scrolls. */
  foot?: ReactNode;
}

/** The frame around both games. */
export function GamePage({ step, children, foot }: Props) {
  return (
    <View style={styles.all}>
      <ScrollView key={step} contentContainerStyle={styles.page}>
        <Games />
        {children}
        <Text kind="note" style={styles.free}>
          Free to play. No money, no prizes.
        </Text>
      </ScrollView>
      {foot}
    </View>
  );
}

const GAMES: [Game, string][] = [['over', 'Next over'], ['five', 'My Five']];

function Games() {
  const open = game.useValue();
  const points = usePointsNow();
  return (
    <View style={styles.games} accessibilityRole="tablist">
      {GAMES.map(([id, title]) => {
        const on = id === open;
        const figure = id === 'five' && points !== null ? number(points) : null;
        return (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={figure ? `${title}, ${figure} points` : title}
            onPress={() => game.set(id)}
            style={({ pressed }) => [styles.game, pressed && styles.pressed, on && styles.on]}
          >
            <Text style={[styles.title, on && styles.onText]} maxFontSizeMultiplier={1.4}>
              {title}
            </Text>
            {figure !== null && (
              <View style={styles.points}>
                <Text style={styles.figure} maxFontSizeMultiplier={1.4}>
                  {figure}
                </Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  all: { flex: 1 },
  page: { paddingVertical: space.md, paddingBottom: space.xl },
  free: { marginTop: space.xl, paddingHorizontal: space.md },
  games: { flexDirection: 'row', marginHorizontal: space.md, marginBottom: space.lg, borderWidth: BAR, borderColor: color.ink, borderRadius: RADIUS },
  game: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, minHeight: TOUCH },
  pressed: { backgroundColor: color.paper2 },
  on: { backgroundColor: color.ink },
  title: { ...font.display, ...type.lg, color: color.ink, textTransform: 'uppercase' },
  onText: { color: color.paper },
  points: { paddingHorizontal: space.xs, borderRadius: RADIUS, backgroundColor: color.accent },
  figure: { ...font.figure, ...type.sm, color: color.ink },
});
