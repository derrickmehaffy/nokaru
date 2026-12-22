/**
 * "Move an item to another meal" (#973): one item of a meal leaves it and becomes its own meal in
 * another slot on the same day, at the same time, with its own numbers. Both writes are one outbox
 * transaction (an update of this meal, a create of the new one), so a crash never leaves the item in
 * neither or both. A meal with one item just changes its slot instead (the Meal chips do that).
 *
 * Never split: a meal logged from a recipe, with label values, from a saved meal or leftover (the
 * leftover's give-back follows the whole meal), eaten at other than one serving (its items are
 * already scaled), or still estimating (no numbers yet). Those move whole only. No contract change:
 * an ordinary update and create.
 */
import type { MealItem } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { emitEnqueued, enqueueInTx } from '@/data/outbox';
import type { MealRow } from '@/data/queries';
import type { Slot } from '@/data/schema';
import { validateInput } from '@/data/inputValidators';

const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
const totalsOf = (items: readonly MealItem[]) => ({
  calories: items.reduce((a, it) => a + it.calories, 0),
  proteinG: round1(items.reduce((a, it) => a + it.proteinG, 0)),
});

type Movable = Pick<MealRow, 'items' | 'calories' | 'recipe' | 'label' | 'source' | 'servings'>;

/** Whether one item can leave this meal on its own. */
export function canSplitItems(m: Movable): boolean {
  return (
    Array.isArray(m.items) &&
    m.items.length > 1 &&
    m.calories != null &&
    m.recipe == null &&
    m.label == null &&
    m.source !== 'saved' &&
    (m.servings ?? 1) === 1
  );
}

/** An item as it travels: its numbers and words, without this meal's per-item notes. */
const travelling = (it: MealItem): MealItem => {
  const { memory: _m, memoryDeclined: _d, ...rest } = it as MealItem & { memory?: unknown; memoryDeclined?: unknown };
  return rest as MealItem;
};

export interface Moved {
  /** The new meal's clientId (Undo deletes it). */
  newClientId: string;
  /** This meal's items and totals before the move (Undo puts them back). */
  before: { items: MealItem[]; calories: number | null; proteinG: number | null };
}

/** The two writes, worked out (pure). */
export function planMove(m: Pick<MealRow, 'items' | 'calories' | 'proteinG' | 'eatenAt' | 'localDate'>, index: number, slot: Slot) {
  const items = m.items ?? [];
  const item = items[index];
  if (!item) throw new Error('no such item');
  const rest = items.filter((_, i) => i !== index);
  return {
    update: { items: rest, ...totalsOf(rest) },
    create: {
      eatenAt: m.eatenAt,
      localDate: m.localDate,
      slot,
      description: item.name.trim().slice(0, 500) || 'Item',
      items: [travelling(item)],
      calories: item.calories,
      proteinG: round1(item.proteinG),
      source: 'manual' as const,
    },
  };
}

/** Moves item `index` of `meal` to its own meal in `slot`. Throws (nothing written) when it can't. */
export async function moveItem(db: Db, meal: MealRow, index: number, slot: Slot): Promise<Moved> {
  if (!canSplitItems(meal)) throw new Error('this meal moves whole only');
  const plan = planMove(meal, index, slot);
  const clientId = newClientId();
  for (const [op, payload] of [
    ['update', plan.update],
    ['create', { ...plan.create, clientId }],
  ] as const) {
    const issues = validateInput('meal_entries', payload, op);
    if (issues && issues.length > 0) throw new Error(`invalid meal_entries ${op}`);
  }
  db.transaction((tx) => {
    enqueueInTx(tx as unknown as Db, { entity: 'meal_entries', clientId: meal.clientId, op: 'update', payload: plan.update });
    enqueueInTx(tx as unknown as Db, { entity: 'meal_entries', clientId, op: 'create', payload: plan.create });
  });
  emitEnqueued();
  return { newClientId: clientId, before: { items: meal.items ?? [], calories: meal.calories, proteinG: meal.proteinG } };
}

/** Undo: the item back in its meal, and the new meal gone (an unsent create is cancelled outright). */
export async function undoMove(db: Db, mealClientId: string, moved: Moved): Promise<void> {
  db.transaction((tx) => {
    enqueueInTx(tx as unknown as Db, { entity: 'meal_entries', clientId: mealClientId, op: 'update', payload: moved.before });
    enqueueInTx(tx as unknown as Db, { entity: 'meal_entries', clientId: moved.newClientId, op: 'delete' });
  });
  emitEnqueued();
}
