import { create } from 'zustand';

export interface GymChoice {
  /**
   * The "This session" pick (brief §3.1): a gym's clientId, null for "No gym set", or
   * undefined when nothing was picked (the pre-selection applies).
   */
  gymClientId: string | null | undefined;
  /** The device-local date the pick was made on; a pick from another day no longer applies. */
  forDate: string | null;
  set: (id: string | null, today: string) => void;
  /** Consumed when the session starts (and on an account wipe). */
  clear: () => void;
}

/**
 * The gym picked for the next session only. In memory, never stored and never synced:
 * it wins over the pre-selection (trip, default, most recently used) until the session
 * starts, and the started session then keeps its own gym in its draft.
 */
export const useGymChoice = create<GymChoice>()((set) => ({
  gymClientId: undefined,
  forDate: null,
  set: (id, today) => set({ gymClientId: id, forDate: today }),
  clear: () => set({ gymClientId: undefined, forDate: null }),
}));
