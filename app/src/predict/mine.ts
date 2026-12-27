import type { MyFive } from '@web/fives.ts';
import { request, session } from '../account/account.ts';
import { match, useBoard, usePiece } from '../live/match.ts';
import { Fives, pointsNow, type FivesView } from './fives.ts';

export const fives = new Fives({ path: (id, what) => `/api/matches/${id}/${what}`, request });

const look = () => fives.follow(match.getBoard(), session.getAccount().user);

/** From the start, so that the tab and the big moments know the points on any screen. Returns how to stop. */
export function followFives() {
  const stops = [match.subscribe(look), session.subscribe(look)];
  look();
  return () => stops.forEach((stop) => stop());
}

/** Reads a piece of the fives, like `useBoard`. */
export const useFives = <T>(select: (view: FivesView) => T, on?: unknown): T => usePiece(fives.subscribe, fives.getView, select, on);

const mineOf = ({ mine }: FivesView): MyFive[] | null => mine;

/** What the five has right now, or null while none is playing. */
export function usePointsNow(): number | null {
  const mine = useFives(mineOf);
  return useBoard((board) => pointsNow(mine, board), mine);
}

/** What this ball brought the five, for the big moments. */
export function gainOf(seq: number): number {
  look(); // whoever asks may have heard of the ball first
  return fives.getView().latest.reduce((sum, gain) => (gain.seq === seq ? sum + gain.points : sum), 0);
}
