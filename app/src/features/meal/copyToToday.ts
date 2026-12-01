/**
 * Copy a meal, or a whole day, to today (feature-gap study #384, P2). A copy is an ordinary exact
 * meal: the original's numbers and items, no new estimate, offline-first through the outbox. Only
 * meals with numbers can be copied (one still estimating, or failed, has none to copy).
 *
 * A copy keeps its recipe link but never its saved-meal link: a meal logged from a leftover names
 * that leftover, and a second meal naming it would use it up again on the server.
 */
import type { MealItem } from '@nokaru/shared';

import type { Db } from '@/data/db';
import type { Slot } from '@/data/schema';
import { deleteMeal, logExactMeal, type ExactMeal } from '@/features/today/logic';

export interface Copyable {
  clientId: string;
  slot: Slot;
  description: string;
  items: MealItem[] | null;
  calories: number | null;
  proteinG: number | null;
  recipe: string | null;
}

/** Whether a meal has numbers to copy. */
export const canCopy = (m: Pick<Copyable, 'calories' | 'proteinG'>): boolean => m.calories != null && m.proteinG != null;

/** The copy as an exact meal: a recipe stays a recipe meal; anything else is its own numbers. */
export function copiedMeal(m: Copyable): ExactMeal {
  return {
    description: m.description,
    items: m.items && m.items.length > 0 ? m.items.map(({ name, portion, calories, proteinG }) => ({ name, portion, calories, proteinG })) : null,
    calories: m.calories,
    proteinG: m.proteinG,
    source: m.recipe ? 'recipe' : 'manual',
    savedMeal: null,
    recipe: m.recipe,
  };
}

/**
 * Logs each copyable meal for today, in its own slot unless `slot` is given, all at `at`. Meals
 * without numbers are skipped. Returns the new meals' clientIds (for Undo), in order.
 */
export async function copyToToday(db: Db, meals: readonly Copyable[], p: { tz: string; at: number; slot?: Slot }): Promise<string[]> {
  const ids: string[] = [];
  for (const m of meals) {
    if (!canCopy(m)) continue;
    ids.push(await logExactMeal(db, copiedMeal(m), { slot: p.slot ?? m.slot, tz: p.tz, at: p.at }));
  }
  return ids;
}

/** Undo: deletes the copies (an unsent create is cancelled outright). */
export async function undoCopies(db: Db, clientIds: readonly string[]): Promise<void> {
  for (const id of clientIds) await deleteMeal(db, id);
}
