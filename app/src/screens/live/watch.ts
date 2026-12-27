import * as Haptics from 'expo-haptics';
import type { Moment } from '@web/moments.ts';
import { match } from '@/live/match.ts';
import { watchBalls } from '@/live/moments.ts';
import { team } from '@/live/team.ts';
import { stadium } from '../../../modules/stadium';

/** The phone shakes when the ball is hit, reaches the rope or breaks the stumps: longer for bad news. */
const shake = ({ mood }: Moment) =>
  Haptics.notificationAsync(mood === 'happy' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error).catch(() => {});

/** Runs while the fan looks at the live screen. Returns how to stop. */
export function watch() {
  let blow: ReturnType<typeof setTimeout>;
  const stop = watchBalls(match, {
    team: team.get,
    onMoment: (moment) => {
      void stadium.play(moment.kind, moment.mood === 'happy', moment.text, moment.score);
      clearTimeout(blow);
      blow = setTimeout(shake, stadium.hits[moment.kind] * 1000, moment);
    },
  });
  return () => {
    stop();
    clearTimeout(blow);
    void stadium.stop();
  };
}
