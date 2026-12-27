import { useSyncExternalStore } from 'react';
import { request, session } from '../account/account.ts';
import { MATCH } from '../config.ts';
import { match } from '../live/match.ts';
import { say } from '../ui/notice.ts';
import { Picks } from './picks.ts';

export const picks = new Picks({ path: `/api/matches/${MATCH}/predictions`, request, tell: say });

/** From the start, so that a fan hears how their over went on any screen. Returns how to stop. */
export function followPicks() {
  const look = () => picks.follow(match.getBoard(), session.getAccount().user);
  const stops = [match.subscribe(look), session.subscribe(look)];
  look();
  return () => stops.forEach((stop) => stop());
}

export const usePicks = () => useSyncExternalStore(picks.subscribe, picks.getView);
