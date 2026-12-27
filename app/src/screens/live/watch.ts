import * as Haptics from 'expo-haptics';
import type { Moment } from '@web/moments.ts';
import { match } from '@/live/match.ts';
import { watchBalls } from '@/live/moments.ts';
import { team } from '@/live/team.ts';
import { comment, react, sit } from '@/sound/sound.ts';
import { stadium } from '../../../modules/stadium';

/** The phone shakes when the ball is hit, reaches the rope or breaks the stumps: longer for bad news. */
const shake = ({ mood }: Moment) =>
  Haptics.notificationAsync(mood === 'happy' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error).catch(() => {});

/** Runs while the fan looks at the live screen. Returns how to stop. */
export function watch() {
  let blow: ReturnType<typeof setTimeout>;
  const leave = sit();
  const stop = watchBalls(match, {
    team: team.get,
    onBall: (ball, { state }) => comment(ball, state!.innings[ball.innings - 1]),
    onMoment: (moment) => {
      react(moment);
      void stadium.play(moment.kind, moment.mood === 'happy', moment.text, moment.score);
      clearTimeout(blow);
      blow = setTimeout(shake, stadium.hits[moment.kind] * 1000, moment);
    },
  });
  return () => {
    stop();
    leave();
    clearTimeout(blow);
    void stadium.stop();
  };
}
