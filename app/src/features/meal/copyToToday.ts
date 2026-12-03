/**
 * Copy a meal, or a whole day, to today (feature-gap study #384, P2). A copy is the same meal again:
 * every field the original had except its identity (a new clientId, today's date and time, and
 * the slot chosen), through the outbox so it works offline. Only meals with numbers can be copied
 * (one still estimating, or failed, has none). A create with calories is never estimated by the
 * server (meal-estimate.ts), whatever its source: no AI call.
 *
 * - **Items are spread as stored** (PM and QA 2 on #387): amounts, units, a label row's `fixed` and
 *   `nutrients`, the My foods link, and `perServing` on the phone. Sync still never sends
 *   `perServing`, and sends `food`/`nutrients` only to a server that has My foods (data/sync.ts).
 * - **The meal's own fields go too:** source, label (a label meal stays a label meal, so the
 *   server sets its exact item again), servings, restaurant portion, recipe, and a receipt
 *   photo's `photoKind` where the row has it.
 * - **Except a saved-meal link:** a meal logged from a leftover names that leftover, and a second
 *   meal naming it would use it up again on the server. Such a copy is `source: manual`.
 */
import { localDateOf, type MealItem } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import type { MealLabel, MealSource, Slot } from '@/data/schema';
import { noGuess } from '@/features/meal/logic';
import { deleteMeal } from '@/features/today/logic';

export interface Copyable {
  clientId: string;
  slot: Slot;
  description: string;
  items: MealItem[] | null;
  calories: number | null;
  proteinG: number | null;
  recipe: string | null;
  source: MealSource;
  label: MealLabel | null;
  servings: number;
  restaurantPortion: boolean;
  /** A receipt photo's mark (photo.md), on rows that have the column. */
  photoKind?: string | null;
}

/** Whether a meal has numbers to copy. */
export const canCopy = (m: Pick<Copyable, 'calories' | 'proteinG'>): boolean => m.calories != null && m.proteinG != null;

/** The new meal's fields, without date, time or slot: the original's, as stored. */
export function copiedMeal(m: Copyable): Record<string, unknown> {
  const fromSaved = m.source === 'saved';
  return {
    description: m.description,
    // Spread, never rebuilt: whatever the stored item carries comes along, except the "About how
    // much?" mark, which belongs to the meal it was estimated for (portion-questions.md §3)
    ...(m.items && m.items.length > 0 ? { items: noGuess(m.items.map((it) => ({ ...it }))) } : {}),
    calories: m.calories,
    proteinG: m.proteinG,
    source: fromSaved ? 'manual' : m.source,
    savedMeal: null,
    recipe: m.recipe,
    servings: m.servings,
    ...(m.restaurantPortion ? { restaurantPortion: true } : {}),
    ...(m.label ? { label: m.label } : {}),
    ...(m.photoKind ? { photoKind: m.photoKind } : {}),
  };
}

/**
 * Logs each copyable meal for today, in its own slot unless `slot` is given, all at `at`. Meals
 * without numbers are skipped. Returns the new meals' clientIds (for Undo), in order.
 */
export async function copyToToday(db: Db, meals: readonly Copyable[], p: { tz: string; at: number; slot?: Slot }): Promise<string[]> {
  const ids: string[] = [];
  const at = new Date(p.at);
  for (const m of meals) {
    if (!canCopy(m)) continue;
    const clientId = newClientId();
    await enqueue(db, {
      entity: 'meal_entries',
      clientId,
      op: 'create',
      payload: { eatenAt: at.toISOString(), localDate: localDateOf(at, p.tz), slot: p.slot ?? m.slot, ...copiedMeal(m) },
    });
    ids.push(clientId);
  }
  return ids;
}

/** Undo: deletes the copies (an unsent create is cancelled outright). */
export async function undoCopies(db: Db, clientIds: readonly string[]): Promise<void> {
  for (const id of clientIds) await deleteMeal(db, id);
}
