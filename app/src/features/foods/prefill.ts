/**
 * A new food's starting values, handed from another screen (the barcode result's "Add the rest?",
 * #406 follow-up). In memory only and taken once: never a route parameter, so no link from outside
 * the app can fill the form.
 */
import { create } from 'zustand';

import type { CheckField } from './barcode/packagePhoto';
import type { FoodDraft } from './draft';

interface Prefill {
  draft: Partial<FoodDraft> | null;
  /** Package photos (package-photos.md §2): the fields to check, marked on the form. */
  check: CheckField[];
  /** A line about the read ("Pack: 6 × 40 g"), shown above the form. */
  note: string | null;
}

const usePrefill = create<Prefill>()(() => ({ draft: null, check: [], note: null }));

export const setFoodPrefill = (draft: Partial<FoodDraft>, extra: { check?: CheckField[]; note?: string | null } = {}) =>
  usePrefill.setState({ draft, check: extra.check ?? [], note: extra.note ?? null });
/** Read without clearing (a state initializer may run twice); the editor clears it once mounted. */
export const peekFoodPrefill = (): Partial<FoodDraft> | null => usePrefill.getState().draft;
export const peekFoodPrefillCheck = (): { check: CheckField[]; note: string | null } => {
  const s = usePrefill.getState();
  return { check: s.check, note: s.note };
};
export const clearFoodPrefill = () => usePrefill.setState({ draft: null, check: [], note: null });
