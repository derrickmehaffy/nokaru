import { create } from 'zustand';

import type { Slot } from '@/data/schema';

export interface LogDraft {
  /** What the user has typed in the log box. */
  text: string;
  /** A slot the user picked; null = the default for the time of day (defaultSlot). */
  slot: Slot | null;
  setText: (text: string) => void;
  setSlot: (slot: Slot | null) => void;
  reset: () => void;
}

/**
 * The Today log box draft. A store rather than component state so it survives the
 * fold/unfold layout swap (the cover and inner layouts mount different trees).
 * In memory only: a half-typed meal isn't worth persisting across an app kill.
 */
export const useLogDraft = create<LogDraft>()((set) => ({
  text: '',
  slot: null,
  setText: (text) => set({ text }),
  setSlot: (slot) => set({ slot }),
  reset: () => set({ text: '', slot: null }),
}));
