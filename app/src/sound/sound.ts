import { callOf } from '@web/calls.ts';
import type { Moment } from '@web/moments.ts';
import type { Ball, Innings } from '@web/types.ts';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { sound, stadium } from '../../modules/stadium';
import { Choice } from '../choice.ts';
import { API } from '../config.ts';
import { clipsOf, firstSpeaker, folder, speakerOf, type Speaker } from './voices.ts';

/** The sound of the stadium, and the commentator over it. One hears it on the live screen only. */

const REACTIONS = {
  happy: { six: ['six', 'drums'], four: ['four', 'drums'], wicket: ['wicket', 'drums'] },
  sad: { six: ['groan'], four: ['groan'], wicket: ['lost'] },
};

/** The fan has not switched it off. That does not mean that it plays: another app may, or the phone is on silent. */
const wanted = new Choice('sound', true);

let playing = false;
const listeners = new Set<() => void>();
sound.addListener('playing', ({ on }) => {
  playing = on;
  for (const listener of listeners) listener();
});

export const usePlaying = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => playing,
  );

/** The button on the scoreboard. */
export function toggle() {
  wanted.set(!playing);
  if (playing) sound.stop();
  else sound.start(true);
}

let seats = 0;

/** Takes a seat in the stadium. Returns how to leave. The last one out switches off the sound (see follow in live/match.ts). */
export function sit() {
  seats++;
  const listen = () => wanted.get() && sound.start(false);
  const turned = AppState.addEventListener('change', (state) => state === 'active' && listen());
  listen();
  return () => {
    turned.remove();
    if (--seats === 0) sound.stop();
  };
}

/** The stands answer when the ball is hit, reaches the rope or breaks the stumps. */
export const react = ({ kind, mood }: Moment) => sound.react(REACTIONS[mood][kind], stadium.hits[kind]);

/** Null for a fan who only wants to hear the stadium. */
export const commentator = new Choice<Speaker | null>('commentary', firstSpeaker(Intl.DateTimeFormat().resolvedOptions().locale));

// A voice that is no longer recorded makes way for another one in the same language.
const kept = commentator.get();
if (kept) commentator.set(speakerOf(kept.language, kept.voice) ?? firstSpeaker('en'));

/** A six, as this voice would call it. */
export function sample(speaker: Speaker) {
  wanted.set(true); // whoever asks to hear a voice wants sound
  sound.audition(clipsOf(speaker, ['six-1', 'six-alluri']), API);
}

export function choose(next: Speaker | null) {
  commentator.set(next);
  sound.keep(next ? folder(next) : '');
  if (next) sample(next);
}

/** Calls a ball that has just been bowled. */
export function comment(ball: Ball, inn: Innings | undefined) {
  const speaker = commentator.get();
  if (!speaker || !inn) return;
  const { clips, big } = callOf(ball, inn);
  const kind = ball.wicket ? 'wicket' : ball.runsBat === 6 ? 'six' : ball.runsBat === 4 ? 'four' : null;
  // First the crowd sees it, then the commentator says it.
  if (clips.length) sound.say(clipsOf(speaker, clips), API, kind ? stadium.hits[kind] + 0.3 : 0, big);
}
