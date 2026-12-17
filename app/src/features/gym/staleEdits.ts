/**
 * An Edit sets save the server refused because the session's sets changed since it was opened
 * (409 `stale_sets`, gym.md workout-sessions `setsRev`): Claude edited them, or another phone did.
 * The phone then has the newer sets, and the user's own edit is kept here, so the session's review
 * can say it wasn't saved and offer it back: Review (Edit sets on the newer sets, to redo it) or
 * Keep mine (send it again, on the newer revision), or Dismiss.
 *
 * Device-only: one kv-store value, never synced, never on the connector. It holds the user's own
 * sets, so sign-out clears it (clearGymAccountState), as every account wipe does. One per session:
 * a later refusal for the same session replaces the earlier one.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import type { WorkoutSet } from './schema';

export const STALE_EDITS_KEY = 'gym.staleEdits';

export interface StaleEdit {
  /** The sets the user saved, as they would have been stored. */
  sets: WorkoutSet[];
  /** When the server refused them (ISO). */
  at: string;
}

type StaleEdits = Record<string, StaleEdit>;

function read(): StaleEdits {
  try {
    const raw = Storage.getItemSync(STALE_EDITS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: StaleEdits = {};
    for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
      const x = e as Partial<StaleEdit> | null;
      if (x && Array.isArray(x.sets) && typeof x.at === 'string') out[k] = { sets: x.sets, at: x.at };
    }
    return out;
  } catch {
    return {};
  }
}

const useStore = create<{ edits: StaleEdits }>()(() => ({ edits: read() }));

function write(edits: StaleEdits): void {
  try {
    if (Object.keys(edits).length === 0) Storage.removeItemSync(STALE_EDITS_KEY);
    else Storage.setItemSync(STALE_EDITS_KEY, JSON.stringify(edits));
  } catch {
    // A storage failure only loses the offer after a restart; this run still shows it
  }
  useStore.setState({ edits });
}

/** The server refused this session's edit as stale: keep the user's sets for the review to offer. */
export function keepStaleEdit(sessionClientId: string, edit: StaleEdit): void {
  write({ ...useStore.getState().edits, [sessionClientId]: edit });
}

/** The user dealt with it (Review saved, Keep mine sent, or Dismiss): forget it. */
export function dropStaleEdit(sessionClientId: string): void {
  const { [sessionClientId]: _gone, ...rest } = useStore.getState().edits;
  write(rest);
}

export function staleEditOf(sessionClientId: string): StaleEdit | null {
  return useStore.getState().edits[sessionClientId] ?? null;
}

export function useStaleEdit(sessionClientId: string | null): StaleEdit | null {
  return useStore((s) => (sessionClientId ? (s.edits[sessionClientId] ?? null) : null));
}

/** Sign-out and every account wipe. */
export function clearStaleEdits(): void {
  write({});
}

/** Tests: re-read storage. */
export function resetStaleEditsCache(): void {
  useStore.setState({ edits: read() });
}
