import type { MatchInfo } from '@web/types.ts';
import { Pressable, StyleSheet } from 'react-native';
import { chooseTeam, useTeam } from '../live/team.ts';
import { NEUTRAL } from '../live/teams.ts';
import { BAR, color, RADIUS, space, TOUCH } from '../theme.ts';
import { say } from './notice.ts';
import { Sheet } from './Sheet.tsx';
import { Text } from './Text.tsx';

interface Props {
  match: MatchInfo;
  /** On the first visit it says where to change it later. */
  first?: boolean;
  onClose?: () => void;
}

/** Asks which team the fan is with: once on the first visit, and again whenever they want to change it. */
export function TeamPicker({ match, first = false, onClose }: Props) {
  const mine = useTeam(match);
  const pick = (id: string) => {
    onClose?.();
    chooseTeam(match.id, id);
    const name = match.teams.find((t) => t.id === id)?.name;
    if (name) say(`You are with ${name}`);
  };
  // Closed without an answer: they keep their team, or are only here to watch.
  const close = () => (mine === null ? pick(NEUTRAL) : onClose?.());

  return (
    <Sheet title="Which team are you with?" onClose={close}>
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
    </Sheet>
  );
}

const styles = StyleSheet.create({
  why: { marginBottom: space.xs, color: color.muted },
  team: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 72, paddingHorizontal: space.md, borderWidth: BAR, borderColor: color.ink, borderRadius: RADIUS },
  pressed: { backgroundColor: color.paper2 },
  mine: { backgroundColor: color.accent },
  name: { flexShrink: 1 },
  short: { color: color.muted },
  none: { alignItems: 'center', justifyContent: 'center', minHeight: TOUCH },
  link: { textDecorationLine: 'underline' },
});
