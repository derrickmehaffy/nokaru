/**
 * A new food's starting values, handed from another screen (the barcode result's "Add the rest?",
 * #406 follow-up). In memory only and taken once: never a route parameter, so no link from outside
 * the app can fill the form.
 */
import { create } from 'zustand';

import type { FoodDraft } from './draft';

interface Prefill {
  draft: Partial<FoodDraft> | null;
}

const usePrefill = create<Prefill>()(() => ({ draft: null }));

export const setFoodPrefill = (draft: Partial<FoodDraft>) => usePrefill.setState({ draft });
/** Read without clearing (a state initializer may run twice); the editor clears it once mounted. */
export const peekFoodPrefill = (): Partial<FoodDraft> | null => usePrefill.getState().draft;
export const clearFoodPrefill = () => usePrefill.setState({ draft: null });
