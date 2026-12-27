import { expect, it } from 'vitest';
import * as web from '@web/commentary.ts';
import type { Commentator } from '@web/commentary.ts';
import { clipsOf, firstSpeaker, LANGUAGES, languages, speakerOf, voicesIn } from '@/sound/voices.ts';

const all: Commentator[] = [
  { id: 'liam', name: 'Liam', about: '', languages: ['en', 'hi', 'ta'] },
  { id: 'sarah', name: 'Sarah', about: '', languages: ['en', 'hi'] },
];

it('knows the same languages as the website', () => {
  expect(LANGUAGES).toEqual(web.LANGUAGES);
  expect(languages()).toEqual(web.languages());
});

it('starts in the language of the phone, or else in English', () => {
  expect(firstSpeaker('hi-IN', all)).toEqual({ language: 'hi', voice: 'liam' });
  expect(firstSpeaker('de-DE', all)).toEqual({ language: 'en', voice: 'liam' });
  expect(firstSpeaker('en', [])).toBeNull();
});

it('keeps the voice when the language changes, if that voice speaks it', () => {
  expect(speakerOf('hi', 'sarah', all)).toEqual({ language: 'hi', voice: 'sarah' });
  expect(speakerOf('ta', 'sarah', all)).toEqual({ language: 'ta', voice: 'liam' });
  expect(voicesIn('ta', all)).toHaveLength(1);
  expect(speakerOf('pa', 'liam', all)).toBeNull();
});

it('finds the recordings', () => {
  expect(clipsOf({ language: 'hi', voice: 'sarah' }, ['six-1', 'six-kolli'])).toEqual(['sarah/hi/six-1', 'sarah/hi/six-kolli']);
});
