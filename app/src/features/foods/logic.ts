/**
 * "My foods" (docs/contracts/my-foods.md §2): the list, and saving and deleting through the outbox.
 * Changing or deleting a food never changes a meal already logged (§2): a meal item copies the
 * food's numbers when it is added.
 */
import { MAX_MY_FOODS, type MyFoodInput } from '@nokaru/shared';
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import { create } from 'zustand';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';

import { myFoods, type MyFoodRow } from './schema';

export { MAX_MY_FOODS };

/** Live foods, most used first, then most recently used, then by name. */
export function foodsList(db: Db): MyFoodRow[] {
  return db
    .select()
    .from(myFoods)
    .where(isNull(myFoods.deletedAt))
    .orderBy(desc(myFoods.useCount), sql`${myFoods.lastUsedAt} IS NULL`, desc(myFoods.lastUsedAt), sql`${myFoods.name} COLLATE NOCASE`)
    .all();
}

/** One live food, or undefined. */
export function foodById(db: Db, clientId: string): MyFoodRow | undefined {
  return db.select().from(myFoods).where(and(eq(myFoods.clientId, clientId), isNull(myFoods.deletedAt))).get();
}

export function liveFoodCount(db: Db): number {
  return db.select({ n: count() }).from(myFoods).where(isNull(myFoods.deletedAt)).get()?.n ?? 0;
}

/** Search as typed: every word in the name or brand, any case. The list's order is kept. */
export function filterFoods<T extends Pick<MyFoodRow, 'name' | 'brand'>>(foods: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...foods];
  return foods.filter((f) => {
    const hay = `${f.name} ${f.brand ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export class TooManyFoods extends Error {
  constructor() {
    super('too many foods');
  }
}

type FoodFields = Omit<MyFoodInput, 'clientId'>;

/** A new food (the cap is checked here too, so the outbox never holds a create the server refuses). */
export async function addFood(db: Db, food: FoodFields): Promise<string> {
  if (liveFoodCount(db) >= MAX_MY_FOODS) throw new TooManyFoods();
  const clientId = newClientId();
  await enqueue(db, { entity: 'my_foods', clientId, op: 'create', payload: { ...food } });
  return clientId;
}

/** Saves only what changed. A food turned manual sends `nutrients: null` (§2). */
export async function updateFood(db: Db, before: MyFoodRow, food: FoodFields): Promise<void> {
  const payload: Record<string, unknown> = {};
  const was: Record<string, unknown> = {
    name: before.name,
    brand: before.brand ?? null,
    servingSize: before.servingSize,
    kcalPerServing: before.kcalPerServing,
    proteinPerServing: before.proteinPerServing,
    nutrients: before.nutrients ?? null,
    source: before.source,
  };
  for (const [k, v] of Object.entries(food)) {
    if (JSON.stringify(v ?? null) !== JSON.stringify(was[k] ?? null)) payload[k] = v ?? null;
  }
  if (Object.keys(payload).length === 0) return;
  await enqueue(db, { entity: 'my_foods', clientId: before.clientId, op: 'update', payload });
}

export function deleteFood(db: Db, clientId: string): Promise<void> {
  return enqueue(db, { entity: 'my_foods', clientId, op: 'delete' });
}

/** "Used 3×" / "Not used yet". */
export const foodUsesText = (n: number) => (n > 0 ? `Used ${n}×` : 'Not used yet');

/**
 * A food's Delete from its edit screen, as a usual's: the edit screen goes back, and My foods
 * hides the row, shows "Food deleted · Undo", and tombstones it when the toast goes.
 */
interface PendingFoodDelete {
  clientId: string | null;
  request: (clientId: string) => void;
  take: () => string | null;
}

export const usePendingFoodDelete = create<PendingFoodDelete>()((set, get) => ({
  clientId: null,
  request: (clientId) => set({ clientId }),
  take: () => {
    const { clientId } = get();
    if (clientId) set({ clientId: null });
    return clientId;
  },
}));
