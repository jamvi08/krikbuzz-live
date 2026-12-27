import { Choice } from '../choice.ts';

/** For fans who are only here to watch. */
export const NEUTRAL = 'none';

/** The id of the fan's team, NEUTRAL, or null for a fan who has not been asked yet. */
export const team = new Choice<string | null>('team', null);
