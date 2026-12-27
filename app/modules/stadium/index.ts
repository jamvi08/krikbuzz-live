import { NativeModule, requireNativeModule, requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

interface Native {
  /** When the ball is hit, reaches the rope or breaks the stumps, in seconds. The sounds wait for it. */
  hits: Record<'four' | 'six' | 'wicket', number>;
  /** `news` can have a second line. */
  play(kind: string, happy: boolean, news: string, score: string): Promise<void>;
  stop(): Promise<void>;
}

/** The night match on the scoreboard and the stands around it, drawn by the phone itself: see the Kotlin files. */
export const stadium = requireNativeModule<Native>('Stadium');

/** The quiet stadium behind the score. Every new `ball` stirs it, more so with runs. */
export const Stands = requireNativeView<ViewProps & { ball: number; runs: number }>('Stadium');

declare class Sound extends NativeModule<{ playing: (event: { on: boolean }) => void }> {
  /** By itself (`byHand` false) it stays quiet when the phone is on silent or another app plays. */
  start(byHand: boolean): void;
  stop(): void;
  /** Sounds of the crowd, `wait` seconds from now. */
  react(names: string[], wait: number): void;
  /** Recordings of the commentator, fetched from `site` the first time. Only `big` news interrupts him. */
  say(paths: string[], site: string, wait: number, big: boolean): void;
  audition(paths: string[], site: string): void;
  /** Takes every voice off this phone but this one. */
  keep(voice: string): void;
}

/** What one hears: see Speaker.kt. */
export const sound = requireNativeModule<Sound>('Sound');
