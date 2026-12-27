import { momentOf, type Moment } from '@web/moments.ts';
import type { Ball } from '@web/types.ts';
import type { Board } from './store.ts';

interface Source {
  getBoard: () => Board;
  subscribe: (listener: () => void) => () => void;
}

interface Watcher {
  team: () => string | null;
  /** Every ball that has just been bowled. */
  onBall?: (ball: Ball, board: Board) => void;
  /** Fours, sixes and wickets. */
  onMoment: (moment: Moment) => void;
}

/** Tells of each ball as it happens. Balls that were missed, or fell while nobody was looking, are not replayed. Returns how to stop. */
export function watchBalls({ getBoard, subscribe }: Source, { team, onBall, onMoment }: Watcher) {
  let seen = getBoard().balls[0]?.seq;
  return subscribe(() => {
    const board = getBoard();
    const ball = board.balls[0];
    if (!ball || ball.seq === seen) return;
    const next = seen !== undefined && ball.seq === seen + 1;
    seen = ball.seq;
    if (!next || !board.linked) return;
    onBall?.(ball, board);
    const moment = momentOf(board.match!, board.state!, ball, team());
    if (moment) onMoment(moment);
  });
}
