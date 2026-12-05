/**
 * "Music buttons on gym screens" (media controls level 1): play or pause, previous and next for the
 * music app that's playing, in the rest bar, a running warm-up or finisher and the incline walk. Off
 * by default (owner, Q6); turning it on stores '1'.
 *
 * A device preference, like "One exercise at a time" (onePage.ts): one kv-store flag, never synced,
 * never an outbox op, not on the profile or the connector, and not account data, so an account
 * clear keeps it.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const MUSIC_BUTTONS_KEY = 'gym.musicButtons';

function read(): boolean {
  try {
    return Storage.getItemSync(MUSIC_BUTTONS_KEY) === '1';
  } catch {
    return false;
  }
}

// Read once at start-up; the switch then updates the store and storage together.
const useStore = create<{ on: boolean }>()(() => ({ on: read() }));

export function musicButtonsOn(): boolean {
  return useStore.getState().on;
}

export function setMusicButtons(on: boolean): void {
  try {
    Storage.setItemSync(MUSIC_BUTTONS_KEY, on ? '1' : '0');
  } catch {
    // A storage failure only loses the preference; the gym screens still follow the switch this run.
  }
  useStore.setState({ on });
}

/** Tests: re-read the value from storage. */
export function resetMusicButtonsCache(): void {
  useStore.setState({ on: read() });
}

export function useMusicButtons(): boolean {
  return useStore((s) => s.on);
}
