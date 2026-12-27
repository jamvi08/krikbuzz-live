import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { doing, fiveStart, PER_TEAM, playerOf, RIVAL, sideOf, SIZE, surprise, type Five } from '@web/fives.ts';
import { overName } from '@web/predictions.ts';
import { surname } from '@web/scoring.ts';
import type { MatchInfo, OverId, Player } from '@web/types.ts';
import { useAccount } from '@/account/account.ts';
import { match, useBoard } from '@/live/match.ts';
import { ROLES } from '@/live/teams.ts';
import { lead, leaders, type Leaders } from '@/predict/fives.ts';
import { useFives } from '@/predict/mine.ts';
import { BAR, color, font, HAIR, RADIUS, space, TOUCH, type } from '@/theme.ts';
import { Button } from '@/ui/Button.tsx';
import { Text } from '@/ui/Text.tsx';
import { useTask } from '@/ui/useTask.ts';
import { GamePage } from './GamePage.tsx';

interface Props {
  start: OverId;
  onSave: (five: Five) => Promise<void>;
  /** To the five they have, if there is one. */
  onBack?: () => void;
  table: ReactNode;
}

/** What they have chosen so far, by match: it survives a visit to the sign-in form. */
const drafts = new Map<string, { players: string[]; chosen: Leaders }>();

export function Picker({ start, onSave, onBack, table }: Props) {
  const { id, teams } = useBoard((board) => board.match!);
  const draft = drafts.get(id);
  const [players, setPlayers] = useState(draft?.players ?? []);
  const [chosen, setChosen] = useState<Leaders>(draft?.chosen ?? {});
  const [last, setLast] = useState(players.length === SIZE); // the step with the captain
  const [hint, setHint] = useState('');
  useEffect(() => void drafts.set(id, { players, chosen }), [id, players, chosen]);
  const from = useBoard(({ state }) => (start.loop > state!.loop ? 'from the first ball of the next match' : `from ${overName(start, state!)}`), start);

  const toggle = (name: string, team: MatchInfo['teams'][number]) => {
    setHint('');
    if (players.includes(name)) return setPlayers(players.filter((other) => other !== name));
    if (players.length === SIZE) return setHint('You have five. Take one out first.');
    if (players.filter((other) => team.players.some((p) => p.name === other)).length === PER_TEAM) return setHint(`Three at most from ${team.name}.`);
    setPlayers([...players, name]);
  };
  const step = (captain: boolean) => {
    setLast(captain);
    setHint('');
  };

  if (last && players.length === SIZE) {
    return <Captain players={players} chosen={chosen} from={from} onChoose={setChosen} onSave={(five) => onSave(five).then(() => void drafts.delete(id))} onBack={() => step(false)} table={table} />;
  }
  return (
    <GamePage step="pick" foot={<Tray players={players} hint={hint} onNext={() => (players.length < SIZE ? setHint(`Pick ${SIZE - players.length} more.`) : step(true))} />}>
      <View style={styles.part}>
        <Text kind="h1">Pick your five</Text>
        <Text style={styles.lede}>
          Every run, wicket and catch of theirs earns you points, {from}. Beat {RIVAL}, the computer, and climb the table.
        </Text>
        <View style={styles.ways}>
          <Button
            title="Surprise me"
            onPress={() => {
              const { match: info, state } = match.getBoard();
              const { players: names, ...rest } = surprise(info!, state!, start);
              setPlayers(names);
              setChosen(rest);
              step(true);
            }}
          />
          {onBack && <Button title="Back" onPress={onBack} />}
        </View>
      </View>
      {teams.map((team) => {
        const taken = team.players.filter(({ name }) => players.includes(name)).length;
        return (
          <View key={team.id} style={styles.team}>
            <View style={styles.teamHead}>
              <Text kind="h2" style={styles.teamName}>
                {team.name}
              </Text>
              <Text style={styles.count}>
                {taken} of {PER_TEAM}
              </Text>
            </View>
            <View style={styles.list}>
              {team.players.map((player, i) => (
                <Choice key={player.name} player={player} at={i} picked={players.includes(player.name)} full={taken === PER_TEAM || players.length === SIZE} onTap={() => toggle(player.name, team)} />
              ))}
            </View>
          </View>
        );
      })}
      {table}
    </GamePage>
  );
}

const LEFT = ['Nothing left to do', 'Can only take catches'];

interface ChoiceProps {
  player: Player;
  at: number;
  picked: boolean;
  full: boolean;
  onTap: () => void;
}

function Choice({ player, at, picked, full, onTap }: ChoiceProps) {
  const now = useBoard(({ match, state, play }) => doing(match!, state!, player, fiveStart(match!, state!, play)), player);
  const average = useFives(({ form }) => (form && form.matches > 0 ? (form.points[player.name] ?? 0) : null), player);
  const small = [now.text || `${ROLES[player.role]}, no. ${at + 1}`, LEFT[now.left]].filter(Boolean).join('. ');
  const quiet = !picked && (full || now.left < 2);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: picked, disabled: !picked && full }}
      accessibilityLabel={`${player.name}. ${small}${average === null ? '' : `. ${average} points a match lately`}`}
      onPress={onTap}
      style={({ pressed }) => [styles.choice, at > 0 && styles.ruled, pressed && styles.pressed, picked && styles.picked]}
    >
      <View style={styles.who}>
        <Text kind="strong" style={quiet && styles.quiet}>
          {player.name}
        </Text>
        <Text kind="note" style={picked && styles.ink}>
          {small}
        </Text>
      </View>
      {average !== null && (
        <View style={styles.form}>
          <Text style={[styles.average, quiet && styles.quiet]} maxFontSizeMultiplier={1.4}>
            {average}
          </Text>
          <Text style={[styles.aMatch, picked && styles.ink]} maxFontSizeMultiplier={1.4}>
            a match
          </Text>
        </View>
      )}
      <View style={[styles.tick, full && !picked && styles.tickOff, picked && styles.tickOn]}>{picked && <View style={styles.hook} />}</View>
    </Pressable>
  );
}

/** Who they have so far, always under the thumb. */
function Tray({ players, hint, onNext }: { players: string[]; hint: string; onNext: () => void }) {
  return (
    <View style={styles.tray}>
      <View accessibilityLiveRegion="polite">
        {hint !== '' && (
          <Text kind="label" style={styles.paper}>
            {hint}
          </Text>
        )}
      </View>
      <View style={styles.trayRow}>
        <View style={styles.slots} accessible accessibilityLabel={`${players.length} of ${SIZE} picked${players.length ? `: ${players.join(', ')}` : ''}`}>
          {Array.from({ length: SIZE }, (_, i) => {
            const name = players[i];
            return name ? (
              <Animated.View key={name} entering={ZoomIn.duration(220)} style={[styles.slot, styles.slotFull]}>
                <Text style={styles.slotName} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                  {surname(name)}
                </Text>
              </Animated.View>
            ) : (
              <View key={i} style={styles.slot}>
                <Text style={styles.slotNumber} maxFontSizeMultiplier={1.2}>
                  {i + 1}
                </Text>
              </View>
            );
          })}
        </View>
        <Button primary title={players.length < SIZE ? `${players.length} of ${SIZE}` : 'Next'} onPress={onNext} style={styles.next} />
      </View>
    </View>
  );
}

interface CaptainProps {
  players: string[];
  chosen: Leaders;
  from: string;
  onChoose: (chosen: Leaders) => void;
  onSave: (five: Five) => Promise<void>;
  onBack: () => void;
  table: ReactNode;
}

function Captain({ players, chosen, from, onChoose, onSave, onBack, table }: CaptainProps) {
  const signedIn = useAccount().user !== null;
  const form = useFives((view) => view.form);
  const info = useBoard((board) => board.match!);
  const { captain, vice } = useBoard((board) => leaders(players, chosen, board, form), `${players} ${chosen.captain} ${chosen.vice} ${form?.matches}`);
  const { busy, error, run } = useTask();
  return (
    <GamePage step="captain">
      <View style={styles.part}>
        <Text kind="h1">Who leads your five?</Text>
        <Text style={styles.lede}>Your captain (C) earns double. Your vice-captain (VC) earns one and a half times.</Text>
        <View style={[styles.list, styles.leaders]}>
          {players.map((name, i) => (
            <View key={name} style={[styles.leader, i > 0 && styles.ruled]}>
              <View style={styles.who}>
                <Text kind="strong">{name}</Text>
                <Text kind="note">{[sideOf(info, name), ROLES[playerOf(info, name)!.role]].join(', ')}</Text>
              </View>
              <Lead title="C" label={`Captain: ${name}`} on={name === captain} onPress={() => onChoose(lead('captain', name, { captain, vice }))} />
              <Lead title="VC" label={`Vice-captain: ${name}`} on={name === vice} onPress={() => onChoose(lead('vice', name, { captain, vice }))} />
            </View>
          ))}
        </View>
        <Text kind="note">Your five counts {from}. You can’t change it once it is locked in.</Text>
        <View accessibilityLiveRegion="assertive">{error !== '' && <Text style={styles.error}>{error}</Text>}</View>
        <View style={styles.ways}>
          {signedIn ? (
            <Button primary title={busy ? 'Locking in' : 'Lock in my five'} busy={busy} onPress={() => void run(() => onSave({ players, captain, vice }))} />
          ) : (
            <Button primary title="Sign in to play" onPress={() => router.navigate('/account')} />
          )}
          <Button title="Change players" onPress={onBack} />
        </View>
      </View>
      {table}
    </GamePage>
  );
}

function Lead({ title, label, on, onPress }: { title: string; label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: on }} onPress={onPress} style={({ pressed }) => [styles.lead, pressed && styles.pressed, on && styles.leadOn]}>
      <Text kind="figure" maxFontSizeMultiplier={1.4}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  part: { gap: space.sm, paddingHorizontal: space.md },
  lede: { color: color.muted },
  ways: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  team: { marginTop: space.xl, paddingHorizontal: space.md },
  teamHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.md, marginBottom: space.sm },
  teamName: { flexShrink: 1 },
  count: { ...font.figure, ...type.sm, color: color.muted },
  list: { borderTopWidth: BAR, borderBottomWidth: BAR, borderColor: color.rule2 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 60, paddingVertical: space.xs, paddingRight: space.xs },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  pressed: { backgroundColor: color.paper2 },
  picked: { paddingLeft: space.sm, backgroundColor: color.accent },
  who: { flex: 1 },
  quiet: { color: color.muted },
  ink: { color: color.ink },
  form: { alignItems: 'flex-end' },
  average: { ...font.figure, ...type.md, lineHeight: 18, color: color.ink },
  aMatch: { ...font.body, fontSize: 12, lineHeight: 15, color: color.muted },
  tick: { alignItems: 'center', width: 24, height: 24, borderWidth: BAR, borderColor: color.ink, borderRadius: 12 },
  tickOff: { borderColor: color.rule },
  tickOn: { backgroundColor: color.ink },
  hook: { width: 7, height: 12, marginTop: 2, borderColor: color.accent, borderRightWidth: 2.5, borderBottomWidth: 2.5, transform: [{ rotate: '45deg' }] },
  tray: { gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.sm, backgroundColor: color.ink },
  paper: { color: color.paper },
  trayRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  slots: { flex: 1, flexDirection: 'row', gap: space.xxs },
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 40, paddingHorizontal: 2, borderWidth: HAIR, borderStyle: 'dashed', borderColor: color.onInk2, borderRadius: RADIUS },
  slotFull: { borderStyle: 'solid', borderColor: color.accent, backgroundColor: color.accent },
  slotName: { ...font.strong, fontSize: 12, lineHeight: 16, color: color.ink },
  slotNumber: { ...font.strong, fontSize: 12, lineHeight: 16, color: color.onInk2 },
  next: { minWidth: 88, paddingHorizontal: space.sm },
  leaders: { marginTop: space.xs },
  leader: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 60, paddingVertical: space.xs },
  lead: { alignItems: 'center', justifyContent: 'center', width: 52, minHeight: TOUCH, borderWidth: BAR, borderColor: color.ink, borderRadius: RADIUS },
  leadOn: { backgroundColor: color.accent },
  error: { ...font.strong, ...type.sm, color: color.error },
});
