import { useSyncExternalStore } from 'react';
import type { Moment } from './moments.ts';
import { IMPACT } from './stadium.ts';

/**
 * The crowd: real recordings, cut into short files in public/crowd (README, "Credits").
 * A browser stays silent until the page is touched for the first time, so any touch wakes the sound up.
 */

const KEY = 'krikbuzz.sound';
const FADE = 0.12;

const FILES = {
  happy: { six: 'six', four: 'four', wicket: 'wicket' },
  sad: { six: 'groan', four: 'groan', wicket: 'lost' },
};

let wanted = read() !== 'off';
let context: AudioContext | undefined;
let playing: { source: AudioBufferSourceNode; volume: GainNode } | undefined;
const sounds = new Map<string, Promise<AudioBuffer>>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

/** Would a cheer be heard right now? */
const audible = () => wanted && context?.state === 'running';

/** Call from a tap or a key press: at any other time the browser refuses. */
export function wake() {
  if (!wanted) return;
  if (!context) {
    context = new AudioContext();
    context.onstatechange = tell;
    for (const file of new Set(Object.values(FILES).flatMap((kinds) => Object.values(kinds)))) void load(file).catch(() => {});
  }
  // Phones also stop the sound during a call or behind the lock screen.
  if (context.state !== 'running') context.resume().catch(() => {});
}

function load(file: string): Promise<AudioBuffer> {
  let sound = sounds.get(file);
  if (!sound) {
    sound = fetch(`/crowd/${file}.mp3`)
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(`${file}: ${response.status}`))))
      .then((bytes) => context!.decodeAudioData(bytes));
    sounds.set(file, sound);
    sound.catch(() => sounds.delete(file)); // try again next time
  }
  return sound;
}

/** The stands answer when the ball is hit, reaches the rope or breaks the stumps. */
export function react({ kind, mood }: Pick<Moment, 'kind' | 'mood'>) {
  hush();
  if (!context || !audible()) return;
  const source = context.createBufferSource();
  const volume = context.createGain();
  source.connect(volume).connect(context.destination);
  const mine = (playing = { source, volume });
  const at = context.currentTime + IMPACT[kind];
  load(FILES[mood][kind]).then(
    (sound) => {
      if (playing !== mine) return;
      source.buffer = sound;
      source.start(at, Math.max(0, context!.currentTime - at));
    },
    () => {}, // no sound is no reason to stop anything else
  );
}

/** Fades out what is playing. */
function hush() {
  if (!context || !playing) return;
  const { source, volume } = playing;
  playing = undefined;
  if (!source.buffer) return;
  volume.gain.setTargetAtTime(0, context.currentTime, FADE / 3);
  source.stop(context.currentTime + FADE);
}

export function toggle() {
  wanted = !audible();
  try {
    localStorage.setItem(KEY, wanted ? 'on' : 'off');
  } catch {
    // Not remembered, but it works until the page is closed.
  }
  if (wanted) wake();
  else hush();
  tell();
}

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Listens for the first touch. Returns how to stop. */
function listen(listener: () => void) {
  listeners.add(listener);
  const touched = (event: Event) => {
    // The sound button decides for itself.
    if (!(event.target instanceof Element && event.target.closest('.sound'))) wake();
  };
  const turned = () => (document.hidden ? hush() : context && wake());
  const touches = ['pointerup', 'touchend', 'click', 'keydown'];
  for (const name of touches) document.addEventListener(name, touched);
  document.addEventListener('visibilitychange', turned);
  return () => {
    listeners.delete(listener);
    for (const name of touches) document.removeEventListener(name, touched);
    document.removeEventListener('visibilitychange', turned);
  };
}

export const useCrowd = () => ({ on: useSyncExternalStore(listen, audible, () => false), toggle });
