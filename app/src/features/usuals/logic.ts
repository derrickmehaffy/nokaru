/**
 * "My usuals" (docs/contracts/meal-finetune.md §D): the saved meals, most logged first, logged again
 * with one tap and edited like a meal. Every write is a local row plus an outbox op.
 *  - Logging one is a meal entry with `source: 'saved'` naming it: the server counts the use
 *    (`useCount`, `lastUsedAt`, #215); the device bumps its own copy at once so the list re-ranks.
 *  - An edit sends `name`, `items`, `calories` and `proteinG`; the server recomputes the totals
 *    from the items too (#213).
 */
import { defaultSlot } from '@nokaru/shared';
import { eq } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import type { UsualRow } from '@/data/queries';
import { savedMeals, type MealItem, type Slot } from '@/data/schema';
import { noGuess } from '@/features/meal/logic';
import { logExactMeal } from '@/features/today/logic';

export const MAX_NAME = 120;

/** Logs a usual now (or into `slot`); returns the new meal's clientId and the slot it went to. */
export async function logUsual(db: Db, u: UsualRow, p: { tz: string; at: number; slot?: Slot }): Promise<{ clientId: string; slot: Slot }> {
  const slot = p.slot ?? defaultSlot(new Date(p.at), p.tz);
  const clientId = await logExactMeal(
    db,
    {
      description: u.description.trim() || u.name,
      items: noGuess(u.items),
      calories: u.calories,
      proteinG: u.proteinG,
      source: 'saved',
      savedMeal: u.documentId,
    },
    { slot, tz: p.tz, at: p.at },
  );
  // The server counts it on sync; the device ranks it at once (a pull brings the real numbers).
  db.update(savedMeals)
    .set({ useCount: u.useCount + 1, lastUsedAt: new Date(p.at).toISOString() })
    .where(eq(savedMeals.clientId, u.clientId))
    .run();
  return { clientId, slot };
}

/** Saves an edit: the name and the numbers (totals are the items' sum when there are items). */
export function saveUsual(
  db: Db,
  clientId: string,
  u: { name: string; items: MealItem[]; calories: number; proteinG: number },
): Promise<void> {
  return enqueue(db, {
    entity: 'saved_meals',
    clientId,
    op: 'update',
    payload: { name: u.name.trim().slice(0, MAX_NAME), items: u.items, calories: u.calories, proteinG: u.proteinG },
  });
}

/** Deletes (tombstones) a usual. Meals logged from it keep their numbers. */
export function deleteUsual(db: Db, clientId: string): Promise<void> {
  return enqueue(db, { entity: 'saved_meals', clientId, op: 'delete' });
}

/** "Logged 3×" / "Not logged yet". */
export const usesText = (n: number) => (n > 0 ? `Logged ${n}×` : 'Not logged yet');
