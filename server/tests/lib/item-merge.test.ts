/** The §E item merge (docs/contracts/meal-finetune.md): what a PUT that leaves out the new fields keeps. */
import { mergeItems, tidyItem, type Item } from '../../src/lib/item-merge';
import { MealItem } from '../../src/shared/schemas';

const rice: Item = { name: 'Rice', portion: '1 cup', calories: 205, proteinG: 4.3, quantity: 1, unit: 'cup' };
const bar: Item = { name: 'Protein bar', portion: '1 bar', calories: 200, proteinG: 20, quantity: 1, unit: 'piece', fixed: 'label' };
const bare = (i: Item): Item => ({ name: i.name, portion: i.portion, calories: i.calories, proteinG: i.proteinG });

describe('quantity and unit', () => {
  it('1. same name and portion, left out: kept', () => {
    expect(mergeItems([bare(rice)], [rice])).toEqual([rice]);
  });
  it('2. a changed portion clears them', () => {
    expect(mergeItems([{ ...bare(rice), portion: '2 cups' }], [rice])).toEqual([{ ...bare(rice), portion: '2 cups' }]);
    expect(tidyItem({ ...rice, quantity: null, unit: null, fixed: null })).toEqual(bare(rice));
  });
  it('3. a changed name clears them', () => {
    expect(mergeItems([{ ...bare(rice), name: 'Brown rice' }], [rice])).toEqual([{ ...bare(rice), name: 'Brown rice' }]);
  });
  it('4. a reordered list matches by name and portion, not position', () => {
    expect(mergeItems([bare(bar), bare(rice)], [rice, bar])).toEqual([bar, rice]);
  });
  it('5. duplicates match in order, each stored item at most once', () => {
    const one = { ...rice, quantity: 1 };
    const two = { ...rice, quantity: 2 };
    expect(mergeItems([bare(rice), bare(rice), bare(rice)], [one, two])).toEqual([one, two, bare(rice)]);
  });
  it('matching trims, and is exact otherwise', () => {
    expect(mergeItems([{ ...bare(rice), name: ' Rice ', portion: '1 cup ' }], [rice])[0]).toMatchObject({ quantity: 1, unit: 'cup' });
    expect(mergeItems([{ ...bare(rice), name: 'rice' }], [rice])[0]).not.toHaveProperty('quantity');
  });
  it('what was sent wins, values or null', () => {
    expect(mergeItems([{ ...bare(rice), quantity: 2, unit: 'cup' }], [rice])[0]).toMatchObject({ quantity: 2, unit: 'cup' });
    expect(mergeItems([{ ...bare(rice), quantity: null, unit: null }], [rice])[0]).toEqual(bare(rice));
    // 12. one null alone clears both
    expect(mergeItems([{ ...bare(rice), quantity: null }], [rice])[0]).toEqual(bare(rice));
    expect(mergeItems([{ ...bare(rice), unit: null }], [rice])[0]).toEqual(bare(rice));
  });
  it('with nothing stored (or a foreign row): only what was sent', () => {
    expect(mergeItems([bare(rice)], null)).toEqual([bare(rice)]);
    expect(mergeItems([rice], undefined)).toEqual([rice]);
  });
});

describe('fixed', () => {
  it('6. a label row sent with the same numbers stays label', () => {
    expect(mergeItems([bare(bar)], [bar])[0].fixed).toBe('label');
  });
  it('7. changed calories or protein: hand', () => {
    expect(mergeItems([{ ...bare(bar), calories: 210 }], [bar])[0].fixed).toBe('hand');
    expect(mergeItems([{ ...bare(bar), proteinG: 21 }], [bar])[0].fixed).toBe('hand');
    expect(mergeItems([{ ...bare(rice), calories: 300 }], [rice])[0].fixed).toBe('hand');
  });
  it('unchanged numbers on an unfixed row stay unfixed; no match stays unset', () => {
    expect(mergeItems([bare(rice)], [rice])[0]).not.toHaveProperty('fixed');
    expect(mergeItems([{ ...bare(bar), name: 'Other bar' }], [bar])[0]).not.toHaveProperty('fixed');
  });
  it('8. explicit null clears it; a sent value wins', () => {
    expect(mergeItems([{ ...bare(bar), fixed: null }], [bar])[0]).not.toHaveProperty('fixed');
    expect(mergeItems([{ ...bare(rice), fixed: 'label' }], [rice])[0].fixed).toBe('label');
  });
});

describe('MealItem: the new fields', () => {
  const base = bare(rice);
  it('quantity and unit together, or not at all; null (one or both) clears; null with a value is refused (12.)', () => {
    expect(MealItem.safeParse({ ...base, quantity: 1, unit: 'cup' }).success).toBe(true);
    expect(MealItem.safeParse({ ...base, quantity: null, unit: null }).success).toBe(true);
    expect(MealItem.safeParse({ ...base, quantity: null }).success).toBe(true);
    expect(MealItem.safeParse({ ...base, unit: null }).success).toBe(true);
    expect(MealItem.safeParse({ ...base, quantity: 1 }).success).toBe(false);
    expect(MealItem.safeParse({ ...base, unit: 'cup' }).success).toBe(false);
    expect(MealItem.safeParse({ ...base, quantity: null, unit: 'g' }).success).toBe(false);
    expect(MealItem.safeParse({ ...base, quantity: 1, unit: null }).success).toBe(false);
  });
  it('quantity bounds: above 0, at most 10000, 3 decimals', () => {
    for (const q of [0.001, 1.125, 10000]) expect(MealItem.safeParse({ ...base, quantity: q, unit: 'g' }).success).toBe(true);
    for (const q of [0, -1, 10000.5, 1.0005]) expect(MealItem.safeParse({ ...base, quantity: q, unit: 'g' }).success).toBe(false);
  });
  it('only the contract units and fixed values', () => {
    expect(MealItem.safeParse({ ...base, quantity: 1, unit: 'gallon' }).success).toBe(false);
    expect(MealItem.safeParse({ ...base, fixed: 'model' }).success).toBe(false);
    expect(MealItem.safeParse({ ...base, fixed: 'hand' }).success).toBe(true);
  });
  it('a row stored before the fields still parses', () => {
    expect(MealItem.parse(base)).toEqual(base);
  });
});
