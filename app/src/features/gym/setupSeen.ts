/**
 * Which exercises' setup text this device has already shown (gym density B). "How to set up"
 * starts closed either way (task COVER); an exercise not seen yet says "How to set up (first time)".
 *
 * Device-only kv `gym.setupSeen`: one key holding a JSON array of exercise (variant) ids, so an
 * account clear is a single remove (accountState.ts). It never syncs. An exercise is marked
 * seen when a session that showed it is saved, so a discarded first visit shows it again.
 */
import Storage from 'expo-sqlite/kv-store';

export const SETUP_SEEN_KEY = 'gym.setupSeen';

export function setupSeen(): Set<string> {
  try {
    const raw = Storage.getItemSync(SETUP_SEEN_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function markSetupSeen(ids: readonly string[]): void {
  const seen = setupSeen();
  const before = seen.size;
  for (const id of ids) seen.add(id);
  if (seen.size === before) return;
  try {
    Storage.setItemSync(SETUP_SEEN_KEY, JSON.stringify([...seen]));
  } catch {
    // Not stored: the setup shows open again next time, which is harmless.
  }
}
