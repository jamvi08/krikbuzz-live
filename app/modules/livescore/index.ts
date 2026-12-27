import { NativeModule, requireNativeModule } from 'expo';
import { Platform } from 'react-native';

declare class LiveScore extends NativeModule<{ running: (event: { on: boolean }) => void }> {
  isRunning(): boolean;
  /** `url` is the match's WebSocket, for when the app is in the background. `snapshot` is a message of the type `snapshot`. */
  start(url: string, snapshot: string): Promise<void>;
  /** While the app is open it knows the score already, so the card needs no connection of its own. */
  feed(snapshot: string): Promise<void>;
  stop(): Promise<void>;
}

/** The score on the lock screen: see LiveScoreService.kt. An iPhone does not have it yet. */
export const card = Platform.OS === 'android' ? requireNativeModule<LiveScore>('LiveScore') : null;
