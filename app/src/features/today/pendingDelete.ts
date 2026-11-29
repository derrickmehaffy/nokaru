/**
 * A delete asked for outside Today (the meal detail's Delete). Today picks it up and runs
 * its own deferred delete: hide the row, "Meal deleted · Undo", tombstone when the toast
 * goes. One flow for both entry points, so the undo window behaves the same.
 */
import { create } from 'zustand';

interface PendingDelete {
  clientId: string | null;
  request: (clientId: string) => void;
  /** Returns the pending clientId (once) and clears it. */
  take: () => string | null;
}

export const usePendingDelete = create<PendingDelete>()((set, get) => ({
  clientId: null,
  request: (clientId) => set({ clientId }),
  take: () => {
    const id = get().clientId;
    if (id) set({ clientId: null });
    return id;
  },
}));
