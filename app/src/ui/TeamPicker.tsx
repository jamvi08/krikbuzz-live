import type { MatchInfo } from '@web/types.ts';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NEUTRAL, team } from '../live/team.ts';
import { BAR, color, RADIUS, space, TOUCH } from '../theme.ts';
import { say } from './notice.ts';
import { Text } from './Text.tsx';

interface Props {
  match: MatchInfo;
  /** On the first visit it says where to change it later. */
  first?: boolean;
  onClose?: () => void;
}

/** Asks which team the fan is with: once on the first visit, and again whenever they want to change it. */
export function TeamPicker({ match, first = false, onClose }: Props) {
  const { bottom } = useSafeAreaInsets();
  const mine = team.useValue();
  const pick = (id: string) => {
    onClose?.();
    team.set(id);
    const name = match.teams.find((t) => t.id === id)?.name;
    if (name) say(`You are with ${name}`);
  };
  // Closed without an answer: they keep their team, or are only here to watch.
  const close = () => (mine === null ? pick(NEUTRAL) : onClose?.());

  return (
    <Modal transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <Pressable style={styles.shade} onPress={close} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: space.md + bottom }]}>
        <Text kind="h1">Which team are you with?</Text>
        <Text style={styles.why}>
          Fours, sixes and wickets will show as good or bad news for your team.
          {first && ' To change it later, open Account.'}
        </Text>
        {match.teams.map(({ id, name, short }) => (
          <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityLabel={name}
            accessibilityState={{ selected: id === mine }}
            onPress={() => pick(id)}
            style={({ pressed }) => [styles.team, pressed && styles.pressed, id === mine && styles.mine]}
          >
            <Text kind="h2" style={styles.name}>
              {name}
            </Text>
            <Text style={id !== mine && styles.short}>{short}</Text>
          </Pressable>
        ))}
        <Pressable accessibilityRole="button" accessibilityState={{ selected: mine === NEUTRAL }} onPress={() => pick(NEUTRAL)} style={styles.none}>
          <Text kind="strong" style={styles.link}>
            No team, just watching
          </Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  shade: { flex: 1, backgroundColor: color.ink, opacity: 0.7 },
  sheet: { gap: space.sm, paddingHorizontal: space.md, paddingTop: space.lg, borderTopWidth: 4, borderColor: color.accent, backgroundColor: color.paper },
  why: { marginBottom: space.xs, color: color.muted },
  team: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 72, paddingHorizontal: space.md, borderWidth: BAR, borderColor: color.ink, borderRadius: RADIUS },
  pressed: { backgroundColor: color.paper2 },
  mine: { backgroundColor: color.accent },
  name: { flexShrink: 1 },
  short: { color: color.muted },
  none: { alignItems: 'center', justifyContent: 'center', minHeight: TOUCH },
  link: { textDecorationLine: 'underline' },
});
