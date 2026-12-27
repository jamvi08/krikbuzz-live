import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { hasCard, startCard, stopCard, useCard } from '@/live/card.ts';
import { useBoard } from '@/live/match.ts';
import { useTeam } from '@/live/team.ts';
import { BAR, color, space } from '@/theme.ts';
import { Button } from '@/ui/Button.tsx';
import { TeamPicker } from '@/ui/TeamPicker.tsx';
import { Commentary } from './Commentary.tsx';
import { Setting } from './Setting.tsx';

/** This phone's own choices, which also work without an account. */
export function Settings() {
  return (
    <View style={styles.settings}>
      <Team />
      <Commentary />
      {hasCard && <LockScreen />}
    </View>
  );
}

function Team() {
  const match = useBoard((board) => board.match);
  const mine = useTeam(match);
  const [choosing, setChoosing] = useState(false);
  if (!match) return null;
  const name = match.teams.find(({ id }) => id === mine)?.name;
  return (
    <Setting
      first
      title={name ?? 'Just watching'}
      note={name ? 'Your team. Big moments show as good or bad news for them.' : 'Pick a team, and big moments show as good or bad news for them.'}
      action={<Button title={name ? 'Change' : 'Pick a team'} onPress={() => setChoosing(true)} />}
    >
      {choosing && <TeamPicker match={match} onClose={() => setChoosing(false)} />}
    </Setting>
  );
}

function LockScreen() {
  const on = useCard();
  return (
    <Setting
      title="Score on the lock screen"
      note="One card for the match you are watching. It changes with every ball, without a sound, and goes away after the match."
      action={<Button title={on ? 'Stop' : 'Start'} onPress={on ? stopCard : startCard} />}
    />
  );
}

const styles = StyleSheet.create({
  settings: { marginTop: space.xl, marginHorizontal: space.md, borderTopWidth: BAR, borderBottomWidth: BAR, borderColor: color.rule2 },
});
