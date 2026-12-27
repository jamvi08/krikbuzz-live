import { requireNativeModule, requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

interface Native {
  /** When the ball is hit, reaches the rope or breaks the stumps, in seconds. The sounds wait for it. */
  hits: Record<'four' | 'six' | 'wicket', number>;
  play(kind: string, happy: boolean, news: string, score: string): Promise<void>;
  stop(): Promise<void>;
}

/** The night match on the scoreboard and the stands around it, drawn by the phone itself: see the Kotlin files. */
export const stadium = requireNativeModule<Native>('Stadium');

/** The quiet stadium behind the score. Every new `ball` stirs it, more so with runs. */
export const Stands = requireNativeView<ViewProps & { ball: number; runs: number }>('Stadium');
