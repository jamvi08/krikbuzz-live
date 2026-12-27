import * as Haptics from 'expo-haptics';
import { signed } from '@web/fives.ts';
import type { Moment } from '@web/moments.ts';
import { match } from '@/live/match.ts';
import { watchBalls } from '@/live/moments.ts';
import { teamOf } from '@/live/team.ts';
import { gainOf } from '@/predict/mine.ts';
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
    team: () => teamOf(match.getBoard().match),
    onBall: (ball, { state }) => comment(ball, state!.innings[ball.innings - 1]),
    onMoment: (moment) => {
      if (teamOf(match.getBoard().match) === null) return; // the question which team they are with is open
      react(moment);
      const gain = gainOf(moment.seq);
      void stadium.play(moment.kind, moment.mood === 'happy', moment.text + (gain ? `\n${signed(gain)} for your five` : ''), moment.score);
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
