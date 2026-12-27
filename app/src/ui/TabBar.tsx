import type { Tabs } from 'expo-router';
import { useEffect, type ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { visited } from '../account/way.ts';
import { openGame, usePointsNow } from '../predict/mine.ts';
import { BAR, color, font, RADIUS, space, TABS } from '../theme.ts';
import { useNotice } from './notice.ts';
import { Text } from './Text.tsx';

type Props = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export function TabBar({ state, descriptors, navigation }: Props) {
  const { bottom } = useSafeAreaInsets();
  const open = state.routes[state.index]!.name;
  useEffect(() => visited(open), [open]);
  return (
    <View>
      <Notice />
      <View style={[styles.tabs, { paddingBottom: bottom }]} accessibilityRole="tablist">
        {state.routes.map((route, i) => {
          if (route.name === 'matches') return null; // one gets there from the bar at the top
          const open = i === state.index;
          const press = () => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (open || event.defaultPrevented) return;
            if (route.name === 'predict') openGame();
            navigation.navigate(route.name, route.params);
          };
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: open }}
              onPress={press}
              style={({ pressed }) => [styles.tab, (open || pressed) && styles.lit, open && styles.open]}
            >
              <Text kind="strong" numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.25} style={!open && styles.quiet}>
                {descriptors[route.key]!.options.title}
              </Text>
              {route.name === 'predict' && <Points />}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** What their five has right now, on the corner of the tab. */
function Points() {
  const points = usePointsNow();
  if (points === null) return null;
  return (
    <View style={styles.points} accessible accessibilityLabel={`${Math.round(points)} points for your five`}>
      <Text style={styles.figure} maxFontSizeMultiplier={1.2}>
        {Math.round(points)}
      </Text>
    </View>
  );
}

function Notice() {
  const text = useNotice();
  return (
    <View accessibilityLiveRegion="polite" style={styles.strip} pointerEvents="none">
      {text !== '' && (
        <View style={styles.notice}>
          <Text kind="label">{text}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', borderTopWidth: BAR, borderColor: color.rule2, backgroundColor: color.paper },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: TABS - BAR, borderTopWidth: 4, borderColor: 'transparent', paddingBottom: 4 },
  lit: { backgroundColor: color.paper2 },
  open: { borderColor: color.ink },
  quiet: { color: color.muted },
  points: { position: 'absolute', top: -6, right: 0, minWidth: 20, alignItems: 'center', paddingHorizontal: 4, borderRadius: RADIUS, backgroundColor: color.accent },
  figure: { ...font.figure, fontSize: 11, lineHeight: 16, color: color.ink },
  // It lies over the foot of the screen, so nothing moves when it comes and goes.
  strip: { position: 'absolute', left: 0, right: 0, bottom: '100%' },
  notice: { justifyContent: 'center', minHeight: 48, paddingHorizontal: space.md, paddingVertical: space.xs, backgroundColor: color.accent },
});
