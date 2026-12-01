/**
 * A usual's Delete from its edit screen (QA on #239): like a meal's, it isn't immediate. The edit
 * screen asks, goes back, and My usuals runs the deferred delete: the row hides, "Usual deleted ·
 * Undo" shows, and the tombstone is enqueued only when the toast goes.
 */
import { create } from 'zustand';

interface PendingUsualDelete {
  clientId: string | null;
  request: (clientId: string) => void;
  /** The pending clientId, once; then it is cleared. */
  take: () => string | null;
}

export const usePendingUsualDelete = create<PendingUsualDelete>()((set, get) => ({
  clientId: null,
  request: (clientId) => set({ clientId }),
  take: () => {
    const { clientId } = get();
    if (clientId) set({ clientId: null });
    return clientId;
  },
}));
