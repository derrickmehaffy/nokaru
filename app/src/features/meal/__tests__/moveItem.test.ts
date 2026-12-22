/**
 * Move an item to another meal (#973): which meals may split, the two writes in one transaction,
 * the totals, and Undo. Synthetic meals.
 */
import { eq } from 'drizzle-orm';
import type { MealItem } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { mealsForDay } from '@/data/queries';
import { mealEntries, outbox } from '@/data/schema';
import { canSplitItems, moveItem, planMove, undoMove } from '../moveItem';

const ID = 'c0000000-0000-4000-8000-000000000001';
const ITEMS: MealItem[] = [
  { name: 'Rice bowl', portion: '1 bowl', calories: 420, proteinG: 9.5 },
  { name: 'Green tea', portion: '1 cup', calories: 0, proteinG: 0 },
  { name: 'Mango', portion: '1 cup', calories: 100, proteinG: 1.4 },
];

let db: Db;
beforeEach(async () => {
  setClock(() => Date.parse('2026-12-20T12:00:00Z'));
  db = createDb('memory');
  await enqueue(db, {
    entity: 'meal_entries',
    clientId: ID,
    op: 'create',
    payload: { eatenAt: '2026-12-20T07:30:00.000Z', localDate: '2026-12-20', slot: 'breakfast', description: 'Breakfast', items: ITEMS, calories: 520, proteinG: 10.9, source: 'manual' },
  });
});
afterEach(() => setClock(null));

const meal = () => mealsForDay(db, '2026-12-20').find((m) => m.clientId === ID)!;

describe('canSplitItems', () => {
  it('a meal of several items with numbers can split; one item, estimating, recipe, label, saved or scaled moves whole', () => {
    const m = meal();
    expect(canSplitItems(m)).toBe(true);
    expect(canSplitItems({ ...m, items: [ITEMS[0]] })).toBe(false);
    expect(canSplitItems({ ...m, calories: null })).toBe(false);
    expect(canSplitItems({ ...m, recipe: 'doc-recipe' })).toBe(false);
    expect(canSplitItems({ ...m, label: { servingSize: '1 bar', kcalPerServing: 200, proteinPerServing: 10, servingsEaten: 1 } as never })).toBe(false);
    expect(canSplitItems({ ...m, source: 'saved' })).toBe(false);
    expect(canSplitItems({ ...m, servings: 0.5 })).toBe(false);
  });
});

describe('planMove', () => {
  it('the rest keeps its totals; the item becomes its own meal at the same time and day', () => {
    const p = planMove(meal(), 2, 'snack');
    expect(p.update).toEqual({ items: [ITEMS[0], ITEMS[1]], calories: 420, proteinG: 9.5 });
    expect(p.create).toMatchObject({ eatenAt: '2026-12-20T07:30:00.000Z', localDate: '2026-12-20', slot: 'snack', description: 'Mango', items: [ITEMS[2]], calories: 100, proteinG: 1.4, source: 'manual' });
  });
});

describe('moveItem and undoMove', () => {
  it('writes the update and the create together, and Undo puts the item back and removes the new meal', async () => {
    const moved = await moveItem(db, meal(), 2, 'snack');
    // Both rows are queued: the breakfast (its unsent create, now with two items) and the snack's create
    const queued = db.select().from(outbox).all().map((o) => o.clientId);
    expect(queued).toEqual(expect.arrayContaining([ID, moved.newClientId]));
    expect(meal().items).toEqual([ITEMS[0], ITEMS[1]]);
    expect(meal().calories).toBe(420);
    const snack = db.select().from(mealEntries).where(eq(mealEntries.clientId, moved.newClientId)).get()!;
    expect(snack).toMatchObject({ slot: 'snack', description: 'Mango', calories: 100, localDate: '2026-12-20' });

    await undoMove(db, ID, moved);
    expect(meal().items).toEqual(ITEMS);
    expect(meal().calories).toBe(520);
    const gone = db.select().from(mealEntries).where(eq(mealEntries.clientId, moved.newClientId)).get();
    expect(gone == null || gone.deletedAt != null).toBe(true);
  });

  it('refuses a meal that moves whole only, and writes nothing', async () => {
    const before = db.select().from(outbox).all().length;
    await expect(moveItem(db, { ...meal(), recipe: 'doc-recipe' }, 0, 'lunch')).rejects.toThrow();
    expect(db.select().from(outbox).all()).toHaveLength(before);
  });
});
