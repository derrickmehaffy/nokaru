/**
 * "Workout layout" (owner-approved swipe design, 2026-12-16): Swipe (the default since the owner's
 * decision of 2026-12-18) or List. Swipe shows one lift a page on the folded screen, with a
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

/**
 * Swipe unless List was picked (owner decision 2026-12-18: "much better and should be the default").
 * The value is stored only when someone picks one in Settings, so a stored 'list' is an explicit
 * choice and stays; nothing stored, or anything else, is Swipe. The unfolded screen ignores it.
 */
function read(): WorkoutLayout {
  try {
    return Storage.getItemSync(WORKOUT_LAYOUT_KEY) === 'list' ? 'list' : 'swipe';
  } catch {
    return 'swipe';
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
