/**
 * The workout notification, app-wide: whenever the app goes to the background during a running or
 * paused workout, wherever the user is (the workout screen, Today, another tab), the ongoing
 * notification shows; back in the app it's cleared. It reads the kv draft at that moment, so it
 * needs no screen mounted (QA on #343: a listener on the workout screen alone missed Today → Home).
 */
import { AppState, type AppStateStatus } from 'react-native';

import { now as clockNow } from '@/data/clock';
import { clearWorkoutNotification, showWorkoutNotification } from './notification';
import { loadActivityDraft } from './timer';

export function onAppStateForWorkout(state: AppStateStatus): void {
  const d = loadActivityDraft();
  if (state === 'active' || !d || d.endedAt != null) clearWorkoutNotification();
  else showWorkoutNotification(d, clockNow());
}

/** Starts watching; returns the stop. Clears a notification left by an app killed in the background. */
export function installWorkoutNotification(): () => void {
  clearWorkoutNotification();
  const sub = AppState.addEventListener('change', onAppStateForWorkout);
  return () => sub.remove();
}
