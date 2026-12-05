/**
 * A delete asked for outside Today (the meal detail's Delete). The screen showing the meal's
 * day picks it up and runs its own deferred delete: hide the row, "Meal deleted · Undo",
 * tombstone when the toast goes. One flow for every entry point, so the undo window behaves
 * the same.
 *
 * The request carries the meal's date, so a past day's meal (opened from History) shows its
 * Undo on that day, not on Today. A past day's screen claims its date while it is mounted;
 * a request for a date nobody claims falls back to Today, so a delete is never lost.
 */
import { create } from 'zustand';

interface PendingDelete {
  clientId: string | null;
  /** The meal's localDate; null for a request without one (Today takes it). */
  localDate: string | null;
  /** Dates a mounted past-day screen handles (a count, in case two are stacked). */
  claims: Record<string, number>;
  request: (clientId: string, localDate?: string | null) => void;
  /**
   * Returns the pending clientId (once) and clears it, when it is for this screen: `forDate`
   * is the screen's date, `fallback` marks Today (it also takes unclaimed dates).
   */
  take: (forDate: string, fallback?: boolean) => string | null;
  /** A past-day screen claims its date while mounted; call the returned function to release. */
  claim: (localDate: string) => () => void;
}

export const usePendingDelete = create<PendingDelete>()((set, get) => ({
  clientId: null,
  localDate: null,
  claims: {},
  request: (clientId, localDate = null) => set({ clientId, localDate }),
  take: (forDate, fallback = false) => {
    const { clientId, localDate, claims } = get();
    if (!clientId) return null;
    const mine =
      localDate === forDate ? !fallback || !claims[forDate] : fallback && (localDate == null || !claims[localDate]);
    if (!mine) return null;
    set({ clientId: null, localDate: null });
    return clientId;
  },
  claim: (localDate) => {
    set((s) => ({ claims: { ...s.claims, [localDate]: (s.claims[localDate] ?? 0) + 1 } }));
    return () =>
      set((s) => {
        const next = { ...s.claims };
        if ((next[localDate] ?? 0) <= 1) delete next[localDate];
        else next[localDate] -= 1;
        return { claims: next };
      });
  },
}));
