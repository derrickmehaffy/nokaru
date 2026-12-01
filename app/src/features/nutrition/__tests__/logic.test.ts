import type { MealDayAggregate } from '@/features/history/queries';
import { isDate, isPeriod, mealNutrients, nutrientRows, nutrientsOf, periodBounds, periodDates, periodStats, shiftPeriod } from '../logic';

const agg = (localDate: string, kcal: number, proteinG: number, o: Partial<MealDayAggregate> = {}): [string, MealDayAggregate] => [
  localDate,
  { localDate, meals: 1, kcal, proteinG, kcalKnown: true, estimating: false, segments: [kcal], ...o },
];

describe('nutrition periods', () => {
  it('bounds: a day, its Monday-to-Sunday week, its calendar month', () => {
    expect(periodBounds('day', '2026-11-28')).toEqual({ from: '2026-11-28', to: '2026-11-28' });
    expect(periodBounds('week', '2026-11-28')).toEqual({ from: '2026-11-23', to: '2026-11-29' });
    expect(periodBounds('month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });

  it('shift: back and on by a day, a week (to its Monday), a month (to its 1st)', () => {
    expect(shiftPeriod('day', '2026-12-01', -1)).toBe('2026-11-30');
    expect(shiftPeriod('week', '2026-11-28', -1)).toBe('2026-11-16');
    expect(shiftPeriod('month', '2026-12-15', -1)).toBe('2026-11-01');
    expect(shiftPeriod('month', '2026-12-15', 1)).toBe('2027-01-01');
  });

  it('dates: a week or month up to yesterday and from the start date; a day is itself', () => {
    expect(periodDates('week', '2026-11-28', '2026-11-28', '2026-11-01')).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']);
    expect(periodDates('month', '2026-11-28', '2026-11-28', '2026-11-25')).toEqual(['2026-11-25', '2026-11-26', '2026-11-27']);
    expect(periodDates('day', '2026-11-28', '2026-11-28', '2026-11-01')).toEqual(['2026-11-28']);
    expect(periodDates('day', '2026-10-01', '2026-11-28', '2026-11-01')).toEqual([]);
  });

  it('route params: only real periods and dates', () => {
    expect([isPeriod('week'), isPeriod('year'), isPeriod(undefined)]).toEqual([true, false, false]);
    expect([isDate('2026-11-28'), isDate('2026-13-40'), isDate('x'), isDate(undefined)]).toEqual([true, false, false, false]);
  });
});

describe('periodStats', () => {
  it('averages counted days only; days on target, under and over by each day’s target; protein days', () => {
    const meals = new Map([
      agg('2026-11-23', 1880, 150), // on target (within 50)
      agg('2026-11-24', 2100, 60), // over, and well short on protein
      agg('2026-11-25', 1500, 150), // under
      agg('2026-11-26', 3000, 20), // a day off: not counted
      agg('2026-11-27', 900, 40, { kcalKnown: false, estimating: true }), // still estimating: not counted
    ]);
    const s = periodStats(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'], meals, new Set(['2026-11-26']), () => 1860, 145);
    expect(s.counted).toBe(3);
    expect(s.kcal).toEqual({ total: 5480, avg: 5480 / 3, avgTarget: 1860, at: 1, under: 1, over: 1 });
    expect(s.protein).toMatchObject({ total: 360, avg: 120, target: 145, reached: 2, of: 3 });
    expect(s.daysOff).toBe(1);
  });

  it('no counted days: no averages', () => {
    const s = periodStats(['2026-11-23'], new Map(), new Set(), () => 1860, 145);
    expect(s.kcal.avg).toBeNull();
    expect(s.protein.avg).toBeNull();
  });
});

describe('label nutrients', () => {
  it('nutrientsOf (an item): only finite, non-negative known nutrients', () => {
    expect(nutrientsOf({ name: 'Oats', calories: 150 })).toBeNull();
    expect(nutrientsOf({ nutrients: { fatG: 12, carbsG: -1, sugarG: Number.NaN, sodiumMg: 300, iron: 5 } })).toEqual({ fatG: 12, sodiumMg: 300 });
    expect(nutrientsOf({ nutrients: 'x' })).toBeNull();
    expect(nutrientsOf(null)).toBeNull();
  });

  it('mealNutrients: sums its items (no per-meal totals in the contract); none: null', () => {
    expect(mealNutrients({ items: [{ name: 'Rice' }, { name: 'Chicken' }] })).toBeNull();
    expect(mealNutrients({ items: null })).toBeNull();
    expect(
      mealNutrients({ items: [{ nutrients: { fatG: 3.5, carbsG: 40 } }, { name: 'Chicken' }, { nutrients: { fatG: 1.2, sodiumMg: 120 } }] }),
    ).toEqual({ fatG: 4.7, carbsG: 40, sodiumMg: 120 });
  });

  it('coverage is per meal: a meal counts for carbs when any of its items has carbs', () => {
    const meals = [
      { items: [{ nutrients: { carbsG: 30 } }, { name: 'Coffee' }] },
      { items: [{ name: 'Apple' }] },
      { items: [{ nutrients: { carbsG: 10, fatG: 2 } }] },
    ];
    expect(nutrientRows(meals.map(mealNutrients))).toEqual([
      { key: 'fatG', name: 'Fat', unit: 'g', total: 2, from: 1, of: 3 },
      { key: 'carbsG', name: 'Carbs', unit: 'g', total: 40, from: 2, of: 3 },
    ]);
  });

  it('rows only for nutrients some meal carries, with "from N of M meals"; none at all: no rows', () => {
    expect(nutrientRows([null, null])).toEqual([]);
    expect(nutrientRows([{ fatG: 10, sodiumMg: 400 }, null, { fatG: 5 }])).toEqual([
      { key: 'fatG', name: 'Fat', unit: 'g', total: 15, from: 2, of: 3 },
      { key: 'sodiumMg', name: 'Sodium', unit: 'mg', total: 400, from: 1, of: 3 },
    ]);
  });
});
