/**
 * The workout's ongoing notification (count-up mode of modules/nokaru-rest-countdown): shown only
 * while the app is in the background during a workout, cleared on return, on finish and on discard.
 * Running, the system's chronometer shows the moving time from `chronometerBase`; paused, a still
 * line. A no-op wherever the native module isn't linked, and every call fails soft.
 */
import { Platform } from 'react-native';

import RestCountdown from '../../../modules/nokaru-rest-countdown';
import { activityCopy, typeName } from './copy';
import { chronometerBase, clockText, isPaused, movingMs, type ActivityDraft } from './timer';

const native = Platform.OS === 'android' && process.env.NODE_ENV !== 'test' ? RestCountdown : null;

/** What the notification shows for this draft at `now` (pure, for tests). */
export function workoutNotification(d: ActivityDraft, now: number): { kind: 'running'; baseMs: number; title: string; body: string } | { kind: 'paused'; title: string; body: string } | null {
  if (d.endedAt != null) return null;
  const title = typeName(d.type);
  if (isPaused(d)) return { kind: 'paused', title: `${title} · ${activityCopy.paused}`, body: clockText(movingMs(d, now)) };
  return { kind: 'running', baseMs: chronometerBase(d, now), title, body: activityCopy.notifBody };
}

export function showWorkoutNotification(d: ActivityDraft, now: number = Date.now()): void {
  const n = workoutNotification(d, now);
  if (!native) return;
  try {
    if (!n) native.clearWorkout();
    else if (n.kind === 'running') native.showWorkout(n.baseMs, n.title, n.body);
    else native.showWorkoutPaused(n.title, n.body);
  } catch {
    // never crash over a notification
  }
}

export function clearWorkoutNotification(): void {
  if (!native) return;
  try {
    native.clearWorkout();
  } catch {
    // ignore
  }
}
