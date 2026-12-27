import { Image, Pressable, StyleSheet } from 'react-native';
import { toggle, usePlaying } from '@/sound/sound.ts';
import { color, space, TOUCH } from '@/theme.ts';
import off from '../../../assets/speaker-off.png';
import on from '../../../assets/speaker-on.png';

/** At the top right of the scoreboard, where the big moments leave room for it. */
export function SoundButton() {
  const playing = usePlaying();
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel="Stadium sound" accessibilityState={{ checked: playing }} onPress={toggle} style={styles.button}>
      <Image source={playing ? on : off} style={styles.icon} tintColor={playing ? color.accent : color.onInk2} fadeDuration={0} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { position: 'absolute', top: space.xs, right: 0, zIndex: 1, alignItems: 'center', justifyContent: 'center', width: TOUCH + space.xs, height: TOUCH },
  icon: { width: 24, height: 24 },
});
