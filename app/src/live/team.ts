import type { MatchInfo } from '@web/types.ts';
import { Platform, Settings } from 'react-native';
import { Choice } from '../choice.ts';
import { storage } from '../storage.ts';
import { teamIn, type Choices } from './teams.ts';

const KEEP = 30;

/** The app once knew only one match, and one team. */
const old = storage.getString('team');
const choices = new Choice<Choices>('teams', old && old !== 'null' ? [['demo', JSON.parse(old) as string]] : []);

// The workflow that films the app on an iPhone cannot tap, so it answers when it starts the app: `-team none`.
const told: unknown = Platform.OS === 'ios' ? Settings.get('team') : undefined;
if (typeof told === 'string') choices.set([['demo', told]]);

type Match = Pick<MatchInfo, 'id' | 'teams'> | null;

/** A team's id, NEUTRAL, or null for a fan who has to be asked. */
export const teamOf = (match: Match) => match && teamIn(match, choices.get());
export function useTeam(match: Match) {
  const all = choices.useValue();
  return match && teamIn(match, all);
}

export const chooseTeam = (matchId: string, team: string) =>
  choices.set([...choices.get().filter(([id]) => id !== matchId), [matchId, team] as Choices[number]].slice(-KEEP));
