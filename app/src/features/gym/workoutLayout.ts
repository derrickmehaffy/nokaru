/**
 * "Workout layout" (owner-approved swipe design, 2026-12-16): List (the default) or Swipe. List is
 * the gym day as it has always been; Swipe shows one lift a page on the folded screen, with a
 * progress strip to jump between them (swipePages.ts). Only how the day is shown changes: the
 * session, its order and its counting are the same either way, so it can be switched mid-workout.
 *
 * A device preference, like "Warm-up sets" (warmupSetting.ts): one kv-store value, never synced,
 * never an outbox op, and not account data, so an account clear keeps it.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const WORKOUT_LAYOUT_KEY = 'gym.workoutLayout';

export type WorkoutLayout = 'list' | 'swipe';

function read(): WorkoutLayout {
  try {
    return Storage.getItemSync(WORKOUT_LAYOUT_KEY) === 'swipe' ? 'swipe' : 'list';
  } catch {
    return 'list';
  }
}

// Read once at start-up; the choice then updates the store and storage together.
const useStore = create<{ layout: WorkoutLayout }>()(() => ({ layout: read() }));

export function workoutLayout(): WorkoutLayout {
  return useStore.getState().layout;
}

export function setWorkoutLayout(layout: WorkoutLayout): void {
  try {
    Storage.setItemSync(WORKOUT_LAYOUT_KEY, layout);
  } catch {
    // A storage failure only loses the preference; the gym day still follows the choice this run.
  }
  useStore.setState({ layout });
}

/** Tests: re-read the value from storage. */
export function resetWorkoutLayoutCache(): void {
  useStore.setState({ layout: read() });
}

export function useWorkoutLayout(): WorkoutLayout {
  return useStore((s) => s.layout);
}
