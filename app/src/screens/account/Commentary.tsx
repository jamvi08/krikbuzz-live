import type { Language } from '@web/commentary.ts';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { choose, commentator, sample } from '@/sound/sound.ts';
import { LANGUAGES, languages, speakerOf, voicesIn } from '@/sound/voices.ts';
import { BAR, color, HAIR, RADIUS, space, TOUCH } from '@/theme.ts';
import { Button } from '@/ui/Button.tsx';
import { Segments } from '@/ui/Segments.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { Text } from '@/ui/Text.tsx';
import { Setting } from './Setting.tsx';

const nameOf = (id: Language) => (id === 'en' ? 'English' : `${LANGUAGES[id][0]} (${LANGUAGES[id][1]})`);

export function Commentary() {
  const speaker = commentator.useValue();
  const [choosing, setChoosing] = useState(false);
  const voices = speaker ? voicesIn(speaker.language) : [];
  const voice = voices.find(({ id }) => id === speaker?.voice);
  const pick = (language: Language | null) => {
    setChoosing(false);
    if (language !== (speaker?.language ?? null)) choose(language && speakerOf(language, speaker?.voice));
  };
  return (
    <Setting
      title="Commentary"
      note={`${voice ? `${voice.name}: ${voice.about}. AI voice by elevenlabs.io.` : 'You only hear the stadium.'} The speaker on the scoreboard turns all sound off.`}
      action={speaker && <Button title="Listen" onPress={() => sample(speaker)} />}
    >
      <View style={styles.choices}>
        <Text kind="label">Language</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Language: ${speaker ? LANGUAGES[speaker.language][1] : 'No commentary'}. Change`}
          onPress={() => setChoosing(true)}
          style={({ pressed }) => [styles.select, pressed && styles.pressed]}
        >
          <Text>{speaker ? nameOf(speaker.language) : 'No commentary'}</Text>
          <View style={styles.arrow} />
        </Pressable>
        {speaker && voices.length > 1 && (
          <Segments label="Voice" options={voices.map(({ id, name }) => [id, name] as const)} value={speaker.voice} onChange={(id) => choose({ ...speaker, voice: id })} />
        )}
      </View>
      {choosing && (
        <Sheet title="Commentary in" onClose={() => setChoosing(false)}>
          <View accessibilityRole="radiogroup">
            {languages().map((id) => (
              <Row key={id} title={nameOf(id)} spoken={LANGUAGES[id][1]} on={id === speaker?.language} onPress={() => pick(id)} />
            ))}
            <Row title="No commentary" on={!speaker} onPress={() => pick(null)} />
          </View>
        </Sheet>
      )}
    </Setting>
  );
}

function Row({ title, spoken, on, onPress }: { title: string; spoken?: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityLabel={spoken ?? title} accessibilityState={{ checked: on }} onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed, on && styles.on]}>
      <Text kind={on ? 'strong' : 'body'}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  choices: { gap: space.xs, marginVertical: space.xs },
  select: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: TOUCH, paddingHorizontal: space.sm, borderWidth: HAIR, borderColor: color.muted, borderRadius: RADIUS },
  arrow: { width: 9, height: 9, marginTop: -5, marginRight: space.xxs, borderColor: color.ink, borderRightWidth: BAR, borderBottomWidth: BAR, transform: [{ rotate: '45deg' }] },
  pressed: { backgroundColor: color.paper2 },
  row: { justifyContent: 'center', minHeight: TOUCH, paddingHorizontal: space.sm, borderBottomWidth: HAIR, borderColor: color.rule },
  on: { backgroundColor: color.accent },
});
