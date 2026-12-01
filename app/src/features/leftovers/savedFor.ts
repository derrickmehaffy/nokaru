import Storage from 'expo-sqlite/kv-store';

/** The kv key noting which leftover "Save the rest" made from a meal (on this device). */
export const savedForKey = (mealClientId: string) => `leftover.savedFor.${mealClientId}`;

/** The clientId of the leftover saved from this meal's rest, if any. */
export function savedRestOf(mealClientId: string): string | null {
  try {
    return Storage.getItemSync(savedForKey(mealClientId));
  } catch {
    return null;
  }
}

export function forgetSavedRest(mealClientId: string): void {
  try {
    Storage.removeItemSync(savedForKey(mealClientId));
  } catch {
    // Only the note is kept; the leftover itself is already deleted
  }
}
