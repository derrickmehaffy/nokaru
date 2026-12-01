/**
 * Label rows' nutrients on a rescale (my-foods.md §3, the PM on #273): the app judges a change the way
 * the server does, so offline it shows what the server will store. Each case runs the app's
 * relabelRows and the server's own labelRows (server/src/lib/item-merge.ts) and compares.
 */
import type { MealItem } from '@/data/schema';
import { labelRows } from '../../../../../server/src/lib/item-merge';
import { relabelRows, scaleItems } from '../logic';

const PER = { kcal: 190, proteinG: 20, nutrients: { fatG: 7, carbsG: 23.4, sugarG: 3, sodiumMg: 135 } };
/** The stored row: 2 bars, as the server keeps it. */
const STORED: MealItem = {
  name: 'Protein bar',
  portion: '2 × 1 bar (40 g)',
  calories: 380,
  proteinG: 40,
  quantity: 2,
  unit: 'serving',
  fixed: 'label',
  food: 'food-1',
  nutrients: { fatG: 14, carbsG: 46.8, sugarG: 6, sodiumMg: 270 },
  perServing: PER,
};
const strip = (rows: MealItem[]) => rows.map(({ perServing: _p, ...r }) => r);
const server = (items: MealItem[], servings: number) =>
  strip(labelRows(items as never, { servings, stored: [STORED] as never, storedServings: 1 }) as MealItem[]);

describe('label rows: the app agrees with the server', () => {
  it('a per-row rescale (2 → 3 bars) keeps the label and scales the nutrients', () => {
    const row: MealItem = { ...STORED, portion: '3 × 1 bar (40 g)', quantity: 3, calories: 570, proteinG: 60 };
    const app = relabelRows([row], 1);
    expect(app[0]).toMatchObject({ fixed: 'label', nutrients: { fatG: 21, carbsG: 70.2, sugarG: 9, sodiumMg: 405 } });
    expect(strip(app)).toEqual(server([row], 1));
  });

  it('"amount eaten" ½ (the meal\'s servings) scales them too', () => {
    const app = relabelRows(scaleItems([STORED], 0.5), 0.5);
    expect(app[0]).toMatchObject({ fixed: 'label', calories: 190, nutrients: { fatG: 7, carbsG: 23.4, sugarG: 3, sodiumMg: 135 } });
    expect(strip(app)).toEqual(server(scaleItems([STORED], 0.5), 0.5));
  });

  it('within ±1 kcal and ±0.1 g is still a rescale (rounding)', () => {
    const row: MealItem = { ...STORED, quantity: 1.5, calories: 286, proteinG: 30.1 };
    expect(strip(relabelRows([row], 1))).toEqual(server([row], 1));
    expect(relabelRows([row], 1)[0].fixed).toBe('label');
  });

  it('numbers that no longer match are a hand edit: no nutrients, no per-serving values', () => {
    const row: MealItem = { ...STORED, calories: 300 };
    const app = relabelRows([row], 1);
    expect(app[0].fixed).toBe('hand');
    expect(app[0]).not.toHaveProperty('nutrients');
    expect(app[0]).not.toHaveProperty('perServing');
    expect(strip(app)).toEqual(server([row], 1));
  });

  it('rows that aren\'t label rows are left as they are', () => {
    const row: MealItem = { name: 'Coffee', portion: '1 cup', calories: 5, proteinG: 0.3, fixed: 'hand' };
    expect(relabelRows([row], 2)).toEqual([row]);
  });
});
