/**
 * The ad-hoc workout's account state on the device (auth/accountDeviceState.ts): the workout in
 * progress (kv `activity.draft`) and its ongoing notification. Cleared with every account wipe,
 * like the gym draft, so a workout never carries over to another account.
 */
import { clearWorkoutNotification } from './notification';
import { clearActivityDraft } from './timer';

export function clearActivityAccountState(): void {
  clearActivityDraft();
  clearWorkoutNotification();
}
