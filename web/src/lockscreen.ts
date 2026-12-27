import { useEffect, useRef, useState } from 'react';
import type { LiveView } from './live.ts';
import { momentOf } from './moments.ts';
import { ballSymbol, currentInnings, oversText, runRate, situation, symbolName, teamById } from './scoring.ts';

/**
 * The live score on a locked phone. Only native apps may put a box of their own there, but
 * every page may play sound, and phones show what is playing on the lock screen. So we play
 * a track nobody can hear, and write the score where the name of the song goes.
 */

const supported =
  typeof window !== 'undefined' && 'mediaSession' in navigator && 'MediaMetadata' in window && matchMedia('(pointer: coarse)').matches;

/** About as long as a match. The demo never ends, and a forgotten phone should not play all night. */
const LONGEST_MS = 3 * 60 * 60_000;

/** 20 seconds, one step of 32,768 away from silence: phones may ignore a track that is short or empty. */
function quietTrack(): string {
  const rate = 8000;
  const samples = rate * 20;
  const wav = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  wav.setUint32(4, 36 + samples * 2, true);
  text(8, 'WAVEfmt ');
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true); // plain samples
  wav.setUint16(22, 1, true); // one channel
  wav.setUint32(24, rate, true);
  wav.setUint32(28, rate * 2, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  text(36, 'data');
  wav.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i += 100) wav.setInt16(44 + i * 2, 1, true);
  return URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
}

export interface LockCard {
  title: string;
  text: string;
  team: string;
  score: string;
  overs: string;
  mood: 'happy' | 'sad' | null;
}

/** What the lock screen says after the last ball. */
export function lockCard({ match, state, balls, status }: LiveView, team: string | null): LockCard | null {
  if (!match || !state) return null;
  const inn = currentInnings(state);
  const last = balls[0];
  const score = `${inn.runs}/${inn.wickets}`;
  const overs = oversText(inn.balls);
  const { short } = teamById(match, inn.batting);

  let text = inn.target === null && !inn.done ? `Run rate ${runRate(inn.runs, inn.balls).toFixed(2)}` : situation(match, state);
  if (last) text += `. Last ball: ${symbolName(ballSymbol(last))}`;
  // An old score must not look live, and there is no status light on a lock screen.
  if (status !== 'live') {
    text = 'Reconnecting';
    if (last) text += `. Score from ${new Date(last.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }
  const mood = (last && momentOf(match, state, last, team)?.mood) ?? null;
  return { title: `${short} ${score} (${overs})`, text, team: short, score, overs, mood };
}

let canvas: HTMLCanvasElement | undefined;
let track: string | undefined;

/** iPhones show the cover as a small square beside the text. Android stretches it behind the text, where a number would be in the way. */
const beside = typeof navigator !== 'undefined' && 'standalone' in navigator;

/** The score as a picture, in the place of the album cover. */
function cover({ team, score, overs, mood }: LockCard): string {
  const size = 512;
  canvas ??= Object.assign(document.createElement('canvas'), { width: size, height: size });
  const pen = canvas.getContext('2d')!;
  const look = getComputedStyle(document.documentElement);
  const colour = (name: string) => look.getPropertyValue(`--color-${name}`);
  pen.fillStyle = colour(mood === 'happy' ? 'accent' : mood === 'sad' ? 'rule-2' : 'ink');
  pen.fillRect(0, 0, size, size);
  pen.fillStyle = colour(mood === 'happy' ? 'accent-ink' : 'paper');
  pen.textAlign = 'center';
  const write = (text: string, px: number, y: number) => {
    pen.font = `${look.getPropertyValue('--display-weight')} ${px}px ${look.getPropertyValue('--font-display')}`;
    pen.fillText(text, size / 2, y, size - 48);
  };
  if (beside) {
    write(team, 96, 124);
    write(score, 250, 348);
    write(`${overs} overs`, 84, 460);
  }
  return canvas.toDataURL('image/png');
}

export interface LockScreen {
  supported: boolean;
  on: boolean;
  problem: string;
  toggle: () => void;
}

export function useLockScreen(view: LiveView, team: string | null): LockScreen {
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState('');
  const audio = useRef<HTMLAudioElement>(null);

  const stop = () => {
    const player = audio.current;
    if (!player) return;
    // Letting go of the track is what takes the card away.
    player.onplay = player.onpause = null;
    player.pause();
    player.removeAttribute('src');
    player.load();
    audio.current = null;
    navigator.mediaSession.metadata = null;
    setOn(false);
  };
  useEffect(() => stop, []);

  /** Has to run inside a tap: phones do not let a page start sound by itself. */
  const toggle = () => {
    if (on) return stop();
    stop();
    setProblem('');
    const player = new Audio((track ??= quietTrack()));
    player.loop = true;
    // The fan can pause on the lock screen, and a phone call pauses it too.
    player.onplay = () => setOn(true);
    player.onpause = () => setOn(false);
    audio.current = player;
    navigator.mediaSession.setActionHandler('play', () => void player.play());
    navigator.mediaSession.setActionHandler('pause', () => player.pause());
    player.play().catch(() => {
      stop();
      setProblem('Your phone did not allow this. Try again.');
    });
  };

  const { match, state, balls, status } = view;
  useEffect(() => {
    if (!audio.current) return;
    const card = lockCard(view, team);
    if (!card) return;
    const text = on ? card.text : 'Stopped. Open the app for the live score.';
    navigator.mediaSession.metadata = new MediaMetadata({
      title: card.title,
      artist: text,
      album: match!.title,
      artwork: [{ src: cover(card), sizes: '512x512', type: 'image/png' }],
    });
    navigator.mediaSession.playbackState = on ? 'playing' : 'paused';
    try {
      navigator.mediaSession.setPositionState({ duration: Infinity }); // live, so there is no end to show
    } catch {
      // Then the phone shows the length of the track.
    }
    // Chat and the leaderboard change the view too, but not this card.
  }, [on, state, balls, status, team]);

  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(stop, LONGEST_MS);
    return () => clearTimeout(timer);
  }, [on]);

  return { supported, on, problem, toggle };
}
