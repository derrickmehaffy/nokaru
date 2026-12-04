/**
 * Recent meals: the latest distinct meals before today, newest first, without deleted meals,
 * logged leftovers, or what Today already offers as a chip.
 */
import { createMemoryDb } from '@/data/db.memory';
import type { Db } from '@/data/db';
import { savedMeals } from '@/data/schema';
import { deleteMeal, logExactMeal, type ExactMeal } from '@/features/today/logic';

import { RECENT_MEALS, recentKey, recentMeals } from '../recent';

const TZ = 'UTC';
const day = (d: string, hh = '12') => Date.parse(`2026-11-${d}T${hh}:00:00Z`);
const TODAY = '2026-11-28';

const meal = (description: string, calories: number | null, proteinG: number | null, over: Partial<ExactMeal> = {}): ExactMeal => ({
  description,
  items: calories == null ? null : [{ name: description, portion: '1', calories, proteinG: proteinG ?? 0 }],
  calories,
  proteinG,
  source: calories == null ? 'ai' : 'manual',
  savedMeal: null,
  recipe: null,
  ...over,
});

let db: Db;
const log = (m: ExactMeal, at: number) => logExactMeal(db, m, { slot: 'lunch', tz: TZ, at });
const names = (skip = {}) => recentMeals(db, TODAY, skip).map((m) => m.description);

beforeEach(() => {
  db = createMemoryDb();
});

it('the latest distinct meals before today, newest first', async () => {
  await log(meal('Chicken bowl', 520, 41), day('20'));
  await log(meal('Oat porridge', 300, 12), day('21'));
  // The same meal again, with other spacing and case: one entry, at its latest
  await log(meal('chicken  BOWL ', 520, 41), day('25'));
  // Same words, other numbers: a different meal
  await log(meal('Chicken bowl', 610, 48), day('22'));
  // Today's meals aren't "recent": they're on the list already
  await log(meal('Toast', 200, 6), day('28', '08'));
  expect(names()).toEqual(['chicken  BOWL ', 'Chicken bowl', 'Oat porridge']);
  expect(recentMeals(db, TODAY)[1]).toMatchObject({ calories: 610, proteinG: 48 });
});

it('keeps at most ten', async () => {
  for (let i = 0; i < 14; i++) await log(meal(`Meal ${i}`, 100 + i, 5), day(String(10 + i)));
  const r = recentMeals(db, TODAY);
  expect(r).toHaveLength(RECENT_MEALS);
  expect(r[0].description).toBe('Meal 13');
});

it('leaves out deleted meals and blank ones', async () => {
  const gone = await log(meal('Fish tacos', 640, 38), day('26'));
  await deleteMeal(db, gone);
  await log(meal('   ', 100, 1), day('26'));
  await log(meal('Rice', 200, 4), day('25'));
  expect(names()).toEqual(['Rice']);
});

it('includes a meal still waiting for its numbers (logging it again asks for an estimate)', async () => {
  await log(meal('Pad thai from the corner place', null, null), day('26'));
  expect(recentMeals(db, TODAY)[0]).toMatchObject({ description: 'Pad thai from the corner place', calories: null });
});

it('leaves out logged leftovers; a deleted saved meal is logged again without its link', async () => {
  const row = (clientId: string, documentId: string, kind: 'usual' | 'leftover' | null, deletedAt: string | null = null) => ({
    clientId,
    documentId,
    updatedAt: '2026-11-01T00:00:00Z',
    deletedAt,
    name: clientId,
    description: clientId,
    items: [],
    calories: 400,
    proteinG: 20,
    kind,
  });
  db.insert(savedMeals)
    .values([row('chili-rest', 'lo1', 'leftover', '2026-11-26T12:00:00Z'), row('usual', 'us1', 'usual'), row('old', 'us2', null, '2026-11-27T00:00:00Z')])
    .run();
  await log(meal('Chili (leftover)', 400, 20, { source: 'saved', savedMeal: 'lo1' }), day('26'));
  await log(meal('Usual lunch', 400, 20, { source: 'saved', savedMeal: 'us1' }), day('25'));
  await log(meal('Old usual', 400, 20, { source: 'saved', savedMeal: 'us2' }), day('24'));
  const r = recentMeals(db, TODAY);
  expect(r.map((m) => m.description)).toEqual(['Usual lunch', 'Old usual']);
  expect(r[0].savedMeal).toBe('us1');
  expect(r[1].savedMeal).toBeNull();
});

it('skips what Today already offers as a chip', async () => {
  const dinner = await log(meal('Steak and rice', 700, 55), day('27', '19'));
  // An older copy of yesterday's dinner is skipped too
  await log(meal('Steak and rice', 700, 55), day('20', '19'));
  await log(meal('Overnight oats', 380, 30, { source: 'recipe', recipe: 'rec-oats' }), day('26'));
  await log(meal('Usual shake', 250, 40, { source: 'saved', savedMeal: 'us9' }), day('25'));
  await log(meal('Soup', 300, 15), day('24'));
  db.insert(savedMeals)
    .values({ clientId: 'shake', documentId: 'us9', updatedAt: '2026-11-01T00:00:00Z', name: 'Usual shake', description: '', items: [], calories: 250, proteinG: 40 })
    .run();
  expect(names()).toEqual(['Steak and rice', 'Overnight oats', 'Usual shake', 'Soup']);
  expect(names({ clientIds: [dinner], recipes: ['rec-oats'], savedMeals: ['us9'] })).toEqual(['Soup']);
});

it('the same key ignores case and spacing only', () => {
  expect(recentKey({ description: ' Chicken  Bowl', calories: 520, proteinG: 41 })).toBe(recentKey({ description: 'chicken bowl', calories: 520, proteinG: 41 }));
  expect(recentKey({ description: 'Chicken bowl', calories: 520, proteinG: 41 })).not.toBe(recentKey({ description: 'Chicken bowl', calories: 520, proteinG: 40 }));
});
