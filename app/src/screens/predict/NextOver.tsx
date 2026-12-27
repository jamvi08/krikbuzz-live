import type { OverId } from '@web/types.ts';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ApiError } from '@/account/session.ts';
import { useBoard } from '@/live/match.ts';
import { picks, usePicks } from '@/predict/mine.ts';
import { BUCKETS, nextOver, overName, sameOver, whenItStarts, type Bucket } from '@/predict/picks.ts';
import { BAR, color, font, space, type } from '@/theme.ts';
import { Button } from '@/ui/Button.tsx';
import { Segments } from '@/ui/Segments.tsx';
import { Text } from '@/ui/Text.tsx';

const OPTIONS = BUCKETS.map(([id, spoken]) => [id, id, spoken] as const);

/** The pick for the next over, or the form to make it. */
export function NextOver() {
  const over = useBoard(({ match, state, play }) => nextOver(match!, state!, play));
  const { name, starts } = useBoard(({ match, state, play }) => {
    const next = nextOver(match!, state!, play);
    return next ? { name: overName(next, state!), starts: whenItStarts(state!, next) } : { name: '', starts: '' };
  });
  const { mine } = usePicks();
  if (!over) return null; // the match has just ended, and the screen says so
  const saved = mine?.predictions.find((p) => sameOver(p, over));
  if (saved) {
    return (
      <View style={styles.picked} accessible accessibilityLiveRegion="polite">
        <Text>
          You picked <Text style={styles.figure}>{saved.bucket}</Text> for {name}.
        </Text>
        <Text kind="note">You can predict again {starts}</Text>
      </View>
    );
  }
  return <Form over={over} name={name} starts={starts} />;
}

function Form({ over, name, starts }: { over: OverId; name: string; starts: string }) {
  const [choice, setChoice] = useState<Bucket | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  // A choice is for one over. When that over starts, nobody should save it for the next by accident.
  const key = `${over.loop}.${over.innings}.${over.over}`;
  const [shown, setShown] = useState(key);
  if (shown !== key) {
    setShown(key);
    setChoice(null);
    if (!busy) setError(choice ? `Too late, that over has started. Pick again for ${name}.` : '');
  }

  const save = async () => {
    if (sending.current) return;
    if (!choice) return setError('Pick a range first.');
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await picks.save(over, choice);
    } catch (err) {
      setError((err as ApiError).message);
    }
    sending.current = false;
    setBusy(false);
  };
  return (
    <View style={styles.form}>
      <Text kind="strong">Runs in {name}</Text>
      <Segments
        label={`Runs in ${name}`}
        options={OPTIONS}
        value={choice}
        figures
        onChange={(bucket) => {
          setChoice(bucket);
          setError('');
        }}
      />
      <Text kind="note">Closes {starts} You can’t change it once saved.</Text>
      <View accessibilityLiveRegion="assertive">{error !== '' && <Text style={styles.error}>{error}</Text>}</View>
      <Button primary title={busy ? 'Saving' : 'Save prediction'} busy={busy} onPress={save} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.sm, marginTop: space.lg },
  picked: { gap: space.xs, marginTop: space.lg, padding: space.md, borderTopWidth: BAR, borderColor: color.rule2, backgroundColor: color.paper2 },
  figure: { ...font.figure },
  error: { ...font.strong, ...type.sm, color: color.error },
});
