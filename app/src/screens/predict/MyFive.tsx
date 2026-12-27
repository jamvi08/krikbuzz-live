import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { begun, fiveStart, sorted, type Five } from '@web/fives.ts';
import { useAccount } from '@/account/account.ts';
import { useBoard } from '@/live/match.ts';
import type { Phase } from '@/predict/fives.ts';
import { fives, useFives } from '@/predict/mine.ts';
import { color, space } from '@/theme.ts';
import { Button } from '@/ui/Button.tsx';
import { Text } from '@/ui/Text.tsx';
import { Table } from './FiveTable.tsx';
import { GamePage } from './GamePage.tsx';
import { Picker } from './Picker.tsx';
import { Squad } from './Squad.tsx';
import { Again, Share, Versus } from './Versus.tsx';

/** The game with five players: picking them, watching them score, and how it went. */
export function MyFive() {
  const { user } = useAccount();
  const { mine, failed } = useFives((view) => ({ mine: view.mine, failed: view.failed }));
  const { now, next, done, loop, playing } = useBoard(({ state, play }) => {
    const fives = sorted(mine, state!, play);
    return { ...fives, loop: state!.loop, playing: fives.now !== undefined && begun(fives.now, state!) };
  }, mine);
  const start = useBoard(({ match, state, play }) => fiveStart(match!, state!, play));
  const [picking, setPicking] = useState(false);
  // The match they picked for has begun or ended meanwhile: show them that, not the list of players.
  const key = `${now?.loop}.${next?.loop}`;
  const [known, setKnown] = useState(key);
  if (known !== key) {
    setKnown(key);
    setPicking(false);
  }

  const shown = now ?? next ?? (done && loop - done.loop <= 1 ? done : undefined);
  const phase: Phase = shown === now ? 'now' : shown === next ? 'next' : 'done';
  const open = start !== null && !next && (!now || start.loop > loop); // they can pick one now
  const save = async (five: Five) => {
    await fives.save(five);
    setPicking(false);
  };
  const table = <Table me={playing ? now : done?.loop === loop ? done : now} />;

  if (user && !mine) {
    return (
      <GamePage step="wait">
        {failed ? (
          <View style={styles.part} accessibilityLiveRegion="assertive">
            <Text kind="h1">We could not load your five</Text>
            <Button title="Try again" onPress={fives.reload} />
          </View>
        ) : (
          <View accessible accessibilityLabel="Loading your five">
            <View style={styles.skeleton} />
            <View style={styles.skeleton} />
          </View>
        )}
        {table}
      </GamePage>
    );
  }
  if (open && (picking || !shown)) return <Picker start={start} onSave={save} onBack={shown && (() => setPicking(false))} table={table} />;
  if (!shown) {
    return (
      <GamePage step="none">
        <View style={styles.part}>
          <Text kind="h1">My Five</Text>
          <Text kind="strong">This match has no over left for a new five.</Text>
        </View>
        {table}
      </GamePage>
    );
  }
  return (
    <GamePage step={`${shown.loop}.${phase}`} band>
      <Versus five={shown} phase={phase} />
      {phase === 'done' && <Share five={shown} />}
      {open && <Again five={shown} over={phase === 'done'} onAgain={save} onNew={() => setPicking(true)} />}
      <Squad five={shown} live={phase === 'now'} />
      {table}
    </GamePage>
  );
}

const styles = StyleSheet.create({
  part: { gap: space.sm, paddingHorizontal: space.md },
  skeleton: { height: 60, marginHorizontal: space.md, marginBottom: space.sm, backgroundColor: color.paper2 },
});
