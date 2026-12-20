/**
 * Local Expo module (Android only): an ongoing, silent rest countdown notification
 * that the system ticks with a count-down chronometer. Null where the native module
 * isn't linked (jest, iOS, web, an old dev client): use src/features/gym/restCountdown.ts.
 */
import { requireOptionalNativeModule, type EventSubscription } from 'expo';

/**
 * GPS distance as the bridge carries it (1.6): a total and an accuracy state, never a position
 * (Security §11.3: no position ever reaches JS).
 */
export interface WorkoutLocationSnapshot {
  running: boolean;
  /** Metres so far, to 0.1. */
  distanceM: number;
  accuracy: 'finding' | 'good' | 'weak';
  /** Only approximate location was granted: the distance is rough. */
  approximate: boolean;
  /** Over about the last minute, m/s; null with too little to go on. */
  speedMps: number | null;
}

export interface NokaruRestCountdownModule {
  /** Post (or replace) the countdown to `endAtMs` (epoch ms). Past ends clear instead. */
  show(endAtMs: number, title: string, body: string): void;
  clear(): void;
  /**
   * The gym session card, counting down to `endAtMs`: under `tag` (the scheduled "Rest done"'s
   * identifier, which replaces it in place at the end), or our own id with null (cardio). A public
   * version (`publicTitle` and the countdown, no lift) for a secure lock screen. No action.
   */
  showCard(endAtMs: number, title: string, body: string, publicTitle: string, tag: string | null): void;
  /** Between sets: "Up next", no time, no action. */
  showUpNext(title: string, body: string, publicTitle: string): void;
  /** Clears the card (our id, and the tagged one when given). */
  clearCard(tag: string | null): void;
  /** The ad-hoc workout: a count-up chronometer from `baseMs` (start + paused time). */
  showWorkout(baseMs: number, title: string, body: string): void;
  /** The workout while paused: no time (a chronometer can't stop). */
  showWorkoutPaused(title: string, body: string): void;
  clearWorkout(): void;
  /**
   * GPS for the workout (walk, run, ride, hike): a foreground service of type `location` that owns the
   * workout notification. Refused (false) unless the app is in the foreground and location is granted.
   * `fresh`: a new workout (the total starts at 0); otherwise Resume carries the total on.
   */
  startWorkoutLocation(fresh: boolean, ride: boolean, metric: boolean, baseMs: number, title: string): boolean;
  /** `keepTotal`: a pause. Otherwise finish, discard or wipe: the points and the saved total go. */
  stopWorkoutLocation(keepTotal: boolean): void;
  workoutDistance(): WorkoutLocationSnapshot;
  locationPermission(): 'none' | 'approximate' | 'precise';
  addListener(event: 'onWorkoutLocation', listener: (s: WorkoutLocationSnapshot) => void): EventSubscription;
}

export default requireOptionalNativeModule<NokaruRestCountdownModule>('NokaruRestCountdown');
