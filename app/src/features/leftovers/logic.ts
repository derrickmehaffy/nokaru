/**
 * Leftovers (docs/contracts/meal-finetune.md §G): the part of a meal not eaten, kept to log later
 * with one tap, for 3 days. A leftover is a saved meal with `kind: 'leftover'` and `expiresAt`.
 *  - "Save the rest for later" on a meal eaten in part creates one from the rest, scaled from the
 *    whole meal (as "Amount eaten" scales), named "{meal} (½)".
 *  - Logging one is a meal entry with `source: 'saved'` naming it: the server uses it up (tombstones
 *    it in the same transaction, no use counted). The device hides it at once, locally only, so an
 *    Undo before the meal syncs (the create is cancelled) lets the next pull bring it back.
 *  - The device hides one once `expiresAt` passes, even offline; the server tombstones it.
 */
import { defaultSlot, LEFTOVER_HOURS } from '@nokaru/shared';
import { and, eq } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import type { LeftoverRow, MealRow } from '@/data/queries';
import { savedMeals, type MealItem, type Slot } from '@/data/schema';
import { fullAmountsOf, scaleItems } from '@/features/meal/logic';
import { logExactMeal } from '@/features/today/logic';

const MAX_NAME = 120;
const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;

/** "½", "¼", "¾" or "40%": how much of the meal a leftover is. */
export function restText(rest: number): string {
  const named: Record<string, string> = { '0.25': '¼', '0.5': '½', '0.75': '¾' };
  const key = String(Math.round(rest * 100) / 100);
  return named[key] ?? `${Math.round(rest * 100)}%`;
}

/** The leftover a meal entry was logged from, when it was one (for `fromLeftover`). */
function parentLeftover(db: Db, meal: Pick<MealRow, 'source' | 'savedMeal'>) {
  if (meal.source !== 'saved' || !meal.savedMeal) return null;
  return (
    db
      .select({ documentId: savedMeals.documentId, expiresAt: savedMeals.expiresAt })
      .from(savedMeals)
      .where(and(eq(savedMeals.documentId, meal.savedMeal), eq(savedMeals.kind, 'leftover')))
      .get() ?? null
  );
}

const savedKey = (mealClientId: string) => `leftover.savedFor.${mealClientId}`;

/** The rest of this meal was already saved as a leftover (on this device). */
export function restSaved(mealClientId: string): boolean {
  try {
    return Storage.getItemSync(savedKey(mealClientId)) != null;
  } catch {
    return false;
  }
}

/**
 * Saves the rest of a meal eaten in part (`servings` below 1) as a leftover. Returns its clientId
 * and when it expires. Expires 72 h from now, or sooner when the meal was itself a leftover (the
 * server caps it the same way through `fromLeftover`).
 */
export async function saveRest(db: Db, meal: MealRow, at: number): Promise<{ clientId: string; expiresAt: string }> {
  const rest = Math.round((1 - meal.servings) * 100) / 100;
  if (!(rest > 0)) throw new Error('nothing left');
  const full = fullAmountsOf(meal);
  const items: MealItem[] = full.items && full.items.length > 0 ? scaleItems(full.items, rest) : [];
  const calories = items.length > 0 ? items.reduce((a, it) => a + it.calories, 0) : Math.round((full.calories ?? 0) * rest);
  const proteinG = items.length > 0 ? round1(items.reduce((a, it) => a + it.proteinG, 0)) : round1((full.proteinG ?? 0) * rest);
  const parent = parentLeftover(db, meal);
  let expires = at + LEFTOVER_HOURS * 3600_000;
  if (parent?.expiresAt) expires = Math.min(expires, Date.parse(parent.expiresAt));
  const expiresAt = new Date(expires).toISOString();
  const clientId = newClientId();
  const base = meal.description.trim() || 'Meal';
  await enqueue(db, {
    entity: 'saved_meals',
    clientId,
    op: 'create',
    payload: {
      name: `${base.slice(0, MAX_NAME - 8)} (${restText(rest)})`,
      description: meal.description.trim().slice(0, 500),
      items: items.map(({ fixed: _f, ...it }) => it),
      calories,
      proteinG,
      kind: 'leftover',
      expiresAt,
      ...(parent?.documentId ? { fromLeftover: parent.documentId } : {}),
    },
  });
  try {
    Storage.setItemSync(savedKey(meal.clientId), clientId);
  } catch {
    // Only the "saved" note is lost; the leftover itself is in the outbox
  }
  return { clientId, expiresAt };
}

/** Logs a leftover now and hides it (the server uses it up when the meal syncs). */
export async function logLeftover(db: Db, l: LeftoverRow, p: { tz: string; at: number; slot?: Slot }): Promise<{ clientId: string; slot: Slot }> {
  const slot = p.slot ?? defaultSlot(new Date(p.at), p.tz);
  const clientId = await logExactMeal(
    db,
    {
      description: l.description.trim() || l.name,
      items: l.items,
      calories: l.calories,
      proteinG: l.proteinG,
      source: 'saved',
      savedMeal: l.documentId,
    },
    { slot, tz: p.tz, at: p.at },
  );
  if (l.documentId) {
    // Local only: the server tombstones it with the meal; a pull before that would bring it back.
    db.update(savedMeals).set({ deletedAt: new Date(p.at).toISOString() }).where(eq(savedMeals.clientId, l.clientId)).run();
  } else {
    // Never synced: cancel its create (the meal then names no leftover)
    await enqueue(db, { entity: 'saved_meals', clientId: l.clientId, op: 'delete' });
  }
  return { clientId, slot };
}

/** "Leftover: Burrito bowl (½)". */
export const leftoverChipTitle = (l: Pick<LeftoverRow, 'name'>) => `Leftover: ${l.name}`;
