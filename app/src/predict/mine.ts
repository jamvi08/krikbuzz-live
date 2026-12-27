import { useSyncExternalStore } from 'react';
import type { MyFive } from '@web/fives.ts';
import { request, session } from '../account/account.ts';
import { Choice } from '../choice.ts';
import { match, useBoard, usePiece } from '../live/match.ts';
import { say } from '../ui/notice.ts';
import { Fives, pointsNow, type FivesView } from './fives.ts';
import { Picks } from './picks.ts';

/** The two games: the runs of the next over, and five players for the rest of the match. */
export type Game = 'over' | 'five';
export const game = new Choice<Game>('game', 'over');

export const picks = new Picks({ path: (id) => `/api/matches/${id}/predictions`, request, tell: say });
export const fives = new Fives({ path: (id, what) => `/api/matches/${id}/${what}`, request });

const look = () => {
  const [board, { user }] = [match.getBoard(), session.getAccount()];
  picks.follow(board, user);
  fives.follow(board, user);
};

/** From the start, so that a fan hears how their over went on any screen. Returns how to stop. */
export function followGames() {
  const stops = [match.subscribe(look), session.subscribe(look)];
  look();
  return () => stops.forEach((stop) => stop());
}

export const usePicks = () => useSyncExternalStore(picks.subscribe, picks.getView);

/** Reads a piece of the fives, like `useBoard`. */
export const useFives = <T>(select: (view: FivesView) => T, on?: unknown): T => usePiece(fives.subscribe, fives.getView, select, on);

const mineOf = ({ mine }: FivesView): MyFive[] | null => mine;

/** What the five has right now, or null while none is playing. */
export function usePointsNow(): number | null {
  const mine = useFives(mineOf);
  return useBoard((board) => pointsNow(mine, board), mine);
}

/** Opens Predict where there is something to see. */
export function openGame() {
  if (pointsNow(fives.getView().mine, match.getBoard()) !== null) game.set('five');
}

/** What this ball brought the five, for the big moments. */
export function gainOf(seq: number): number {
  look(); // whoever asks may have heard of the ball first
  return fives.getView().latest.reduce((sum, gain) => (gain.seq === seq ? sum + gain.points : sum), 0);
}
