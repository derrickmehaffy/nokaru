/**
 * The My gyms toast, in memory. A store rather than screen state, because a toast often
 * outlives the screen that raised it: deleting a gym from its detail returns to the list,
 * which then shows "{gym} is now your default · Change".
 */
import { create } from 'zustand';

import { gfmt, gymsCopy } from './copy';

/**
 * How long a toast with an action stays up: every gym and gyms toast with Undo (the voice toast,
 * "Log as planned"'s toast) and "{gym} is now your default · Change". The app-wide value from
 * `@/ui/toast`, shared with Today's Undo (PM, 2026-12-04): 6 s was short for someone who has just
 * pulled the phone out at the gym (QA 1 on #637). While a screen reader is on, a toast with an
 * action stays until the next toast or the screen is left.
 */
export { UNDO_TOAST_MS } from '@/ui/toast';
/** A toast with nothing to tap: a short note. */
export const PLAIN_TOAST_MS = 2500;

export interface GymsToast {
  message: string;
  /** Offer "Change" (the default picker) next to the message. */
  change?: { label: string };
}

interface NoticeState {
  toast: GymsToast | null;
  /** Bumped with every new toast, so the same message twice restarts its timer. */
  seq: number;
  show: (toast: GymsToast) => void;
  hide: () => void;
}

export const useGymsNotice = create<NoticeState>()((set) => ({
  toast: null,
  seq: 0,
  show: (toast) => set((s) => ({ toast, seq: s.seq + 1 })),
  hide: () => set({ toast: null }),
}));

/** "{gym} is your default." */
export function noticeDefaultSet(name: string): void {
  useGymsNotice.getState().show({ message: gfmt('gyms.default.set', { gym: name }) });
}

/** After deleting the default: "{gym} is now your default · Change", or nothing when no gym is left. */
export function noticeDefaultMoved(promoted: { name: string } | null): void {
  if (!promoted) {
    useGymsNotice.getState().hide();
    return;
  }
  // gyms.default.moved is split at " · " into the message and its action, before {gym}
  // is filled, so a name with " · " in it stays whole.
  const [template, label] = gymsCopy['gyms.default.moved'].split(' · ');
  const message = template.replace('{gym}', () => promoted.name);
  useGymsNotice.getState().show({ message, change: { label } });
}
