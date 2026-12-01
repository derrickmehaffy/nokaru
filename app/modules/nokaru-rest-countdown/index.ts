/**
 * Local Expo module (Android only): an ongoing, silent rest countdown notification
 * that the system ticks with a count-down chronometer. Null where the native module
 * isn't linked (jest, iOS, web, an old dev client): use src/features/gym/restCountdown.ts.
 */
import { requireOptionalNativeModule } from 'expo';

export interface NokaruRestCountdownModule {
  /** Post (or replace) the countdown to `endAtMs` (epoch ms). Past ends clear instead. */
  show(endAtMs: number, title: string, body: string): void;
  clear(): void;
  /** The ad-hoc workout: a count-up chronometer from `baseMs` (start + paused time). */
  showWorkout(baseMs: number, title: string, body: string): void;
  /** The workout while paused: no time (a chronometer can't stop). */
  showWorkoutPaused(title: string, body: string): void;
  clearWorkout(): void;
}

export default requireOptionalNativeModule<NokaruRestCountdownModule>('NokaruRestCountdown');
