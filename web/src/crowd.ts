import { useSyncExternalStore } from 'react';
import type { Moment } from './moments.ts';
import { IMPACT } from './stadium.ts';

/**
 * The sound of the stadium: a quiet hum all the time, a roar, a groan and drums at the big
 * moments (public/crowd; see README, "Credits"), and the commentator over all of it. Browsers
 * stay silent until the page is touched, clicked or typed on for the first time. Scrolling
 * with a mouse does not count.
 */

const KEY = 'krikbuzz.sound';
const FADE = 0.12;
const HUM = { loud: 0.5, from: 0.5, long: 11 };
/** The commentator: how loud on average, and how much of the crowd is left meanwhile. */
const VOICE = { loud: 0.2, crowd: 0.4, gap: 0.06 };
/** A call about an ordinary ball that is later than this, because it was still loading, is old news. */
const LATE = 1;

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
let talk: (Playing & { until: number }) | undefined;
/** Everything but the commentator goes through here. */
let crowd: GainNode | undefined;
/** Is the app open? Then it plays, on whatever screen the fan is. */
let seated = false;
/** How many things need silence right now, such as an open microphone. */
let held = 0;
const sounds = new Map<string, Promise<AudioBuffer>>();
const listeners = new Set<() => void>();

const running = () => context?.state === 'running';
const stateOf = (): Sound => (!wanted || typeof AudioContext === 'undefined' ? 'off' : running() ? 'on' : 'waiting');

/** After anything has changed: start or stop the hum, and tell the button. */
function tend() {
  const should = seated && !held && stateOf() === 'on' && !document.hidden;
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
    crowd = context.createGain();
    crowd.connect(context.destination);
    context.onstatechange = () => {
      if (running()) for (const file of new Set(Object.values(FILES).flatMap((kinds) => Object.values(kinds).flat()))) void load(`crowd/${file}`).catch(() => {});
      tend();
    };
  }
  // Phones also stop the sound during a call or behind the lock screen.
  if (!running()) context.resume().catch(() => {});
}

/** `file` is a path under public, without the ending. */
function load(file: string): Promise<AudioBuffer> {
  let sound = sounds.get(file);
  if (!sound) {
    sound = fetch(`/${file}.mp3`)
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(`${file}: ${response.status}`))))
      .then((bytes) => context!.decodeAudioData(bytes));
    sounds.set(file, sound);
    sound.catch(() => sounds.delete(file)); // try again next time
  }
  return sound;
}

/** Makes room: a voice nobody listens to any more would only fill the phone's memory. */
export function forget(start: string) {
  for (const file of sounds.keys()) if (file.startsWith(start)) sounds.delete(file);
}

function player(loud: number, into: AudioNode = crowd!): Playing {
  const volume = context!.createGain();
  volume.gain.value = loud;
  volume.connect(into);
  return { volume, sources: [] };
}

function startHum() {
  const mine = (hum = player(0));
  load('crowd/hum').then(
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
  if (reaction) fade(reaction);
  reaction = undefined;
  if (held || stateOf() !== 'on') return;
  const mine = (reaction = player(1));
  const at = context!.currentTime + IMPACT[kind];
  for (const file of FILES[mood][kind]) {
    load(`crowd/${file}`).then(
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
  for (const playing of [reaction, talk]) if (playing) fade(playing);
  reaction = talk = undefined;
}

/** Silence until what this returns is called: for a fan who speaks into the microphone, or hears an answer. */
export function hold(): () => void {
  let mine = true;
  held++;
  hush();
  tend();
  return () => {
    if (!mine) return;
    mine = false;
    held--;
    tend();
  };
}

/** Where the words begin and end, in seconds, and what brings every voice to the same loudness. */
export function measure(sound: Pick<AudioBuffer, 'sampleRate' | 'getChannelData'>) {
  const samples = sound.getChannelData(0);
  const { sampleRate } = sound;
  let [first, last, peak, sum] = [samples.length, 0, 0, 0];
  samples.forEach((sample, i) => {
    const size = Math.abs(sample);
    if (size < 0.01) return;
    first = Math.min(first, i);
    last = i;
    peak = Math.max(peak, size);
    sum += size * size;
  });
  if (!peak) return { from: 0, long: 0, loud: 0 };
  const average = Math.sqrt(sum / (last - first + 1));
  return { from: first / sampleRate, long: (last - first + 1) / sampleRate, loud: Math.min(VOICE.loud / average, 0.95 / peak) };
}

/**
 * The commentator says these recordings one after the other, `wait` seconds from now. Big news
 * interrupts him. An ordinary ball does not: he leaves it out if he is still talking.
 */
export async function say(files: string[], wait: number, big: boolean) {
  if (held || stateOf() !== 'on') return;
  const asked = context!.currentTime;
  if (talk && !big && asked < talk.until) return;
  if (talk) fade(talk);
  const mine = (talk = { ...player(1, context!.destination), until: Infinity });
  // Only the names of the demo's players are recorded. Without the name, the rest still makes sense.
  const loaded = (await Promise.all(files.map((file) => load(file).catch(() => null)))).filter((sound) => sound !== null);
  if (talk !== mine) return;
  const now = context!.currentTime;
  if (loaded.length === 0 || (!big && now > asked + LATE)) return void (talk = undefined);

  const start = Math.max(asked + wait, now);
  mine.until = start;
  for (const sound of loaded) {
    const { from, long, loud } = measure(sound);
    const volume = context!.createGain();
    volume.gain.value = loud;
    volume.connect(mine.volume);
    const source = context!.createBufferSource();
    source.buffer = sound;
    source.connect(volume);
    source.start(mine.until, from, long);
    mine.sources.push(source);
    mine.until += long + VOICE.gap;
  }
  crowd!.gain.cancelScheduledValues(now);
  crowd!.gain.setTargetAtTime(VOICE.crowd, start, 0.06);
  crowd!.gain.setTargetAtTime(1, mine.until, 0.25);
}

/** Says something at once, wherever the fan is in the app. Only works from a click: whoever asks to hear a voice wants sound. */
export async function audition(files: string[]) {
  if (!wanted) toggle();
  wake();
  await context?.resume();
  await say(files, 0, true);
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
