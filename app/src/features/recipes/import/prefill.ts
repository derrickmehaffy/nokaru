/**
 * An imported recipe's starting values, handed to New recipe (recipe import design, "Check it").
 * In memory only and taken once: never a route parameter, so no link from outside the app can fill
 * the form (the same pattern as features/foods/prefill.ts).
 */
import { create } from 'zustand';

import type { RecipeFields } from '../mine/form';

export interface RecipePrefill {
  fields: RecipeFields;
  /** The banner: where it came from, and what didn't fit. */
  banner: string;
}

const usePrefill = create<{ prefill: RecipePrefill | null }>()(() => ({ prefill: null }));

export const setRecipePrefill = (prefill: RecipePrefill) => usePrefill.setState({ prefill });
/** Read without clearing (a state initializer may run twice); the form clears it once mounted. */
export const peekRecipePrefill = (): RecipePrefill | null => usePrefill.getState().prefill;
export const clearRecipePrefill = () => usePrefill.setState({ prefill: null });
