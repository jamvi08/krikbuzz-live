import { useSyncExternalStore } from 'react';
import type { Moment } from './moments.ts';
import { IMPACT } from './stadium.ts';

/**
 * The sound of the stadium: a quiet hum all the time, and a roar, a groan and drums at the big
 * moments (public/crowd; see README, "Credits"). Browsers stay silent until the page is
 * touched, clicked or typed on for the first time. Scrolling with a mouse does not count.
 */

const KEY = 'krikbuzz.sound';
const FADE = 0.12;
const HUM = { loud: 0.5, from: 0.5, long: 11 };

const FILES = {
  happy: { six: ['six', 'drums'], four: ['four', 'drums'], wicket: ['wicket', 'drums'] },
  sad: { six: ['groan'], four: ['groan'], wicket: ['lost'] },
};

/** `waiting`: the fan has not switched it off, but the browser still wants a click. */
type Sound = 'on' | 'off' | 'waiting';

interface Playing {
  volume: GainNode;
  sources: AudioBufferSourceNode[];
}

let wanted = read() !== 'off';
let context: AudioContext | undefined;
let reaction: Playing | undefined;
let hum: Playing | undefined;
/** Is the fan looking at the match? */
let seated = false;
const sounds = new Map<string, Promise<AudioBuffer>>();
const listeners = new Set<() => void>();

const running = () => context?.state === 'running';
const stateOf = (): Sound => (!wanted || typeof AudioContext === 'undefined' ? 'off' : running() ? 'on' : 'waiting');

/** After anything has changed: start or stop the hum, and tell the button. */
function tend() {
  const should = seated && stateOf() === 'on' && !document.hidden;
  if (should && !hum) startHum();
  if (!should && hum) {
    fade(hum);
    hum = undefined;
  }
  listeners.forEach((listener) => listener());
}

/** Works from a click, a touch or a key press. At any other time most browsers refuse, and we stay `waiting`. */
export function wake() {
  if (!wanted || typeof AudioContext === 'undefined') return;
  if (!context) {
    context = new AudioContext();
    context.onstatechange = () => {
      if (running()) for (const file of new Set(Object.values(FILES).flatMap((kinds) => Object.values(kinds).flat()))) void load(file).catch(() => {});
      tend();
    };
  }
  // Phones also stop the sound during a call or behind the lock screen.
  if (!running()) context.resume().catch(() => {});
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

function player(loud: number): Playing {
  const volume = context!.createGain();
  volume.gain.value = loud;
  volume.connect(context!.destination);
  return { volume, sources: [] };
}

function startHum() {
  const mine = (hum = player(0));
  load('hum').then(
    (sound) => {
      if (hum !== mine) return;
      const source = context!.createBufferSource();
      source.buffer = sound;
      source.loop = true;
      source.loopStart = HUM.from;
      source.loopEnd = HUM.from + HUM.long;
      source.connect(mine.volume);
      source.start(0, HUM.from);
      mine.sources.push(source);
      mine.volume.gain.setTargetAtTime(HUM.loud, context!.currentTime, 0.5);
    },
    () => {
      if (hum === mine) hum = undefined;
    },
  );
}

/** The stands answer when the ball is hit, reaches the rope or breaks the stumps. */
export function react({ kind, mood }: Pick<Moment, 'kind' | 'mood'>) {
  hush();
  if (stateOf() !== 'on') return;
  const mine = (reaction = player(1));
  const at = context!.currentTime + IMPACT[kind];
  for (const file of FILES[mood][kind]) {
    load(file).then(
      (sound) => {
        if (reaction !== mine) return;
        const source = context!.createBufferSource();
        source.buffer = sound;
        source.connect(mine.volume);
        source.start(at, Math.max(0, context!.currentTime - at));
        mine.sources.push(source);
      },
      () => {}, // no sound is no reason to stop anything else
    );
  }
}

function fade({ volume, sources }: Playing) {
  volume.gain.setTargetAtTime(0, context!.currentTime, FADE / 3);
  for (const source of sources) source.stop(context!.currentTime + FADE);
}

function hush() {
  if (reaction) fade(reaction);
  reaction = undefined;
}

export function toggle() {
  wanted = stateOf() !== 'on';
  try {
    localStorage.setItem(KEY, wanted ? 'on' : 'off');
  } catch {
    // Not remembered, but it works until the page is closed.
  }
  if (wanted) wake();
  else hush();
  tend();
}

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Takes a seat, and waits for the first touch. Returns how to leave. */
export function sit(listener: () => void) {
  listeners.add(listener);
  seated = true;
  const touched = (event: Event) => {
    // The sound button decides for itself.
    if (!(event.target instanceof Element && event.target.closest('.sound'))) wake();
  };
  const turned = () => {
    if (document.hidden) hush();
    else wake();
    tend();
  };
  const touches = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
  for (const name of touches) document.addEventListener(name, touched);
  document.addEventListener('visibilitychange', turned);
  wake(); // some browsers allow it at once, for pages they know well
  tend();
  return () => {
    listeners.delete(listener);
    seated = listeners.size > 0;
    for (const name of touches) document.removeEventListener(name, touched);
    document.removeEventListener('visibilitychange', turned);
    tend();
  };
}

export const useCrowd = () => ({ sound: useSyncExternalStore(sit, stateOf, (): Sound => 'off'), toggle });
