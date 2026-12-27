import { useSyncExternalStore } from 'react';
import { callOf } from './calls.ts';
import recorded from './commentators.json';
import { audition, forget, say } from './crowd.ts';
import { IMPACT } from './stadium.ts';
import type { Ball, Innings } from './types.ts';

/** Who comments on the match, and in which language. The fan chooses, and this phone remembers. */

/** In their own words, and in English. */
export const LANGUAGES = {
  en: ['English', 'English'],
  hi: ['हिन्दी', 'Hindi'],
  mr: ['मराठी', 'Marathi'],
  ta: ['தமிழ்', 'Tamil'],
  te: ['తెలుగు', 'Telugu'],
  bn: ['বাংলা', 'Bengali'],
  gu: ['ગુજરાતી', 'Gujarati'],
  kn: ['ಕನ್ನಡ', 'Kannada'],
  ml: ['മലയാളം', 'Malayalam'],
  pa: ['ਪੰਜਾਬੀ', 'Punjabi'],
} as const;
export type Language = keyof typeof LANGUAGES;

export interface Commentator {
  id: string;
  name: string;
  about: string;
  /** Only those that are recorded completely. */
  languages: Language[];
}

export interface Choice {
  language: Language;
  voice: string;
}

/** Written by the recording script. */
const commentators = recorded as Commentator[];

const KEY = 'krikbuzz.commentary';

/** The languages there is a voice for. */
export const languages = (all = commentators) =>
  (Object.keys(LANGUAGES) as Language[]).filter((id) => all.some((voice) => voice.languages.includes(id)));
export const voicesIn = (language: Language, all = commentators) => all.filter((voice) => voice.languages.includes(language));

/** Somebody who speaks this language: the same voice as before if possible. */
export function speaker(language: Language, before?: string, all = commentators): Choice | null {
  const voices = voicesIn(language, all);
  const voice = voices.find(({ id }) => id === before) ?? voices[0];
  return voice ? { language, voice: voice.id } : null;
}

/** What was chosen, or else the language of the phone, or else English. */
export function remembered(all = commentators, spoken: readonly string[] = navigator.languages): Choice | null {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored === 'off') return null;
    const [language, voice] = (stored ?? '').split(' ') as [Language, string?];
    const choice = speaker(language, voice, all);
    if (choice) return choice;
  } catch {
    // Storage is blocked.
  }
  const known = languages(all);
  const own = spoken.map((tag) => tag.slice(0, 2) as Language).find((id) => known.includes(id));
  const language = own ?? (known.includes('en') ? 'en' : known[0]);
  return language ? speaker(language, undefined, all) : null;
}

let choice = typeof navigator === 'undefined' ? null : remembered();
const listeners = new Set<() => void>();

const files = ({ language, voice }: Choice, clips: string[]) => clips.map((clip) => `voice/${voice}/${language}/${clip}`);

/** A six, as this voice would call it. */
export const sample = (from: Choice) => audition(files(from, ['six-1', 'six-alluri']));

export function choose(next: Choice | null) {
  if (choice && choice.voice + choice.language !== (next && next.voice + next.language)) forget('voice/');
  choice = next;
  try {
    localStorage.setItem(KEY, next ? `${next.language} ${next.voice}` : 'off');
  } catch {
    // Not remembered, but it holds until the page is closed.
  }
  listeners.forEach((listener) => listener());
  if (next) sample(next);
}

export const useCommentary = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => choice,
    () => choice,
  );

/** Calls a ball that has just been bowled. */
export function comment(ball: Ball, inn: Innings) {
  if (!choice) return;
  const { clips, big } = callOf(ball, inn);
  const kind = ball.wicket ? 'wicket' : ball.runsBat === 6 ? 'six' : ball.runsBat === 4 ? 'four' : null;
  // First the crowd sees it, then the commentator says it.
  if (clips.length) say(files(choice, clips), kind ? IMPACT[kind] + 0.3 : 0, big);
}
