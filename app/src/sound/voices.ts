import type { Commentator, Language } from '@web/commentary.ts';
import recorded from '@web/commentators.json';

/** Who comments on the match, and in which language. The website keeps the same list, but its file needs a browser. */

/** In their own words, and in English. */
export const LANGUAGES: Record<Language, readonly [string, string]> = {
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
};

export interface Speaker {
  language: Language;
  voice: string;
}

const commentators = recorded as Commentator[];

/** The languages there is a voice for. */
export const languages = (all = commentators) => (Object.keys(LANGUAGES) as Language[]).filter((id) => all.some((voice) => voice.languages.includes(id)));

export const voicesIn = (language: Language, all = commentators) => all.filter((voice) => voice.languages.includes(language));

/** Somebody who speaks this language: the same voice as before if possible. */
export function speakerOf(language: Language, before?: string, all = commentators): Speaker | null {
  const voices = voicesIn(language, all);
  const voice = voices.find(({ id }) => id === before) ?? voices[0];
  return voice ? { language, voice: voice.id } : null;
}

/** Before the fan has chosen: the language of the phone, or else English. */
export function firstSpeaker(spoken: string, all = commentators): Speaker | null {
  const known = languages(all);
  const own = spoken.slice(0, 2) as Language;
  const language = known.includes(own) ? own : known.includes('en') ? 'en' : known[0];
  return language ? speakerOf(language, undefined, all) : null;
}

/** Where the recordings of this voice are, on the website and on the phone. */
export const folder = ({ voice, language }: Speaker) => `${voice}/${language}`;

export const clipsOf = (speaker: Speaker, clips: string[]) => clips.map((clip) => `${folder(speaker)}/${clip}`);
