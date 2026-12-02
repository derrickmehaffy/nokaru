/**
 * Copy a meal, or a whole day, to today (feature-gap study #384, P2). A copy is a new meal with
 * the original's numbers and items, whole, and no new estimate, written through the outbox so it
 * works offline. Only meals with numbers can be copied (one still estimating, or failed, has none).
 *
 * - **Items are copied whole:** amounts, units, a label row's `fixed` and `nutrients`, and the My
 *   foods link. Only `perServing` (server-owned) is left out. Sync still sends `food` and
 *   `nutrients` only to a server that has My foods (data/sync.ts pushData).
 * - **A label meal stays a label meal:** its `label` is sent with `source: label` and the same
 *   servings, and the server sets the exact item from the label again (photo.md), so it still
 *   counts in Nutrition's "From labels" (QA 2 on #387).
 * - **A copy keeps a recipe link but never a saved-meal link:** a meal logged from a leftover names
 *   that leftover, and a second meal naming it would use it up again on the server.
 * - Anything else is `source: manual`, with its own numbers.
 */
import { localDateOf, type MealItem } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import type { MealLabel, MealSource, Slot } from '@/data/schema';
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
}

/** Whether a meal has numbers to copy. */
export const canCopy = (m: Pick<Copyable, 'calories' | 'proteinG'>): boolean => m.calories != null && m.proteinG != null;

/** An item as it goes out again: everything but the server-owned `perServing`. */
function copiedItem(it: MealItem): MealItem {
  const { perServing: _server, ...rest } = it as MealItem & { perServing?: unknown };
  return rest;
}

/** The new meal's fields (no date, time or slot): see the module comment for what is kept. */
export function copiedMeal(m: Copyable): Record<string, unknown> {
  const items = m.items && m.items.length > 0 ? m.items.map(copiedItem) : null;
  const base = {
    description: m.description,
    ...(items ? { items } : {}),
    calories: m.calories,
    proteinG: m.proteinG,
    savedMeal: null,
  };
  if (m.source === 'label' && m.label) {
    return { ...base, source: 'label', label: m.label, servings: m.servings, recipe: null };
  }
  return { ...base, source: m.recipe ? 'recipe' : 'manual', recipe: m.recipe };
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
