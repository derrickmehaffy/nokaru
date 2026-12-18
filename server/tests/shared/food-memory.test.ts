/**
 * docs/contracts/food-memory.md: the shared vectors (synthetic foods only). The name key (§3), the
 * sources and their order (§2), strict matching scaled per unit, the no-amount rule, units that
 * don't convert, the 0.1–10× guard, rounding, and the rows that are never replaced (§1).
 */
import { applyFoodMemory, buildFoodMemory, changedRows, foodKey, type MemorySource } from '../../src/shared/food-memory';

const item = (name: string, portion: string, calories: number, proteinG: number, over: Record<string, unknown> = {}) => ({ name, portion, calories, proteinG, ...over });
const src = (from: MemorySource['from'], updatedAt: string, i: ReturnType<typeof item>): MemorySource => ({ from, updatedAt, item: i });

describe('foodKey (§3)', () => {
  it('folds case, accents, punctuation, numbers, amount words, fillers and descriptors; singular; sorted', () => {
    expect(foodKey('Greek Yogurt Cup')).toBe('greek yogurt');
    expect(foodKey('Crème brûlée')).toBe('brulee creme');
    expect(foodKey('jalapeño')).toBe(foodKey('jalapeno'));
    expect(foodKey('boiled eggs')).toBe('boiled egg');
    expect(foodKey('a cup of plain oats')).toBe('oat'); // "oats" and "oat" are one food (PM on #867)
    expect(foodKey('Original oat bars')).toBe('bar oat');
    expect(foodKey('berries')).toBe('berry');
    expect(foodKey('tomatoes')).toBe('tomato');
    for (const word of ['hummus', 'couscous', 'asparagus', 'swiss']) expect(foodKey(word)).toBe(word);
    expect(foodKey('of the')).toBeNull();
    expect(foodKey('')).toBeNull();
  });

  it('each singular and its plural are one key (QA 3 on #867)', () => {
    const pairs: Array<[string, string]> = [
      ['cookie', 'cookies'], ['brownie', 'brownies'], ['smoothie', 'smoothies'], ['veggie', 'veggies'],
      ['quiche', 'quiches'], ['brioche', 'brioches'], ['loaf', 'loaves'], ['leaf', 'leaves'],
      ['peach', 'peaches'], ['dish', 'dishes'], ['berry', 'berries'], ['tomato', 'tomatoes'], ['egg', 'eggs'], ['pie', 'pies'],
      ['oat', 'oats'], ['kiwi', 'kiwis'], ['salami', 'salamis'], ['panini', 'paninis'], ['chili', 'chilis'], ['sushi', 'sushis'], ['pepperoni', 'pepperonis'],
    ];
    for (const [one, many] of pairs) expect([one, foodKey(many)]).toEqual([one, foodKey(one)]);
    expect(foodKey('chocolate chip cookies')).toBe(foodKey('chocolate chip cookie'));
    // The exceptions still hold
    for (const word of ['hummus', 'couscous', 'asparagus', 'swiss']) expect(foodKey(word)).toBe(word);
    expect(foodKey('glass')).toBe('glass');
  });

  it('"Eggs" for 2 and "Egg" for 1 are one food, and the number scales (PM on #867)', () => {
    const memory = buildFoodMemory([{ from: 'edit', updatedAt: '2026-12-01T00:00:00Z', item: item('Eggs', '2 eggs', 156, 12.6, { quantity: 2, unit: 'piece' }) }]);
    const [one] = applyFoodMemory([item('Egg', '1 egg', 90, 7, { quantity: 1, unit: 'piece' })], memory).items;
    expect(one).toMatchObject({ calories: 78, proteinG: 6.3, memory: { from: 'edit' } });
  });

  it('numbers stay tokens: "7 grain bread" isn’t "grain bread" (PM on #857)', () => {
    expect(foodKey('7 grain bread')).toBe('7 bread grain');
    expect(foodKey('7 grain bread')).not.toBe(foodKey('grain bread'));
  });

  it('is strict: a different word is a different food', () => {
    expect(foodKey('chocolate milk')).not.toBe(foodKey('milk'));
    expect(foodKey('oat milk')).not.toBe(foodKey('oat bar'));
  });
});

describe('buildFoodMemory (§2)', () => {
  it('the strongest source wins across levels, the newest within one', () => {
    const memory = buildFoodMemory([
      src('fix', '2026-12-10T00:00:00Z', item('oat bar', '1 bar', 300, 3)),
      src('edit', '2026-12-01T00:00:00Z', item('oat bar', '1 bar', 200, 5)),
      src('edit', '2026-12-05T00:00:00Z', item('oat bar', '1 bar', 210, 6)),
      src('label', '2026-12-12T00:00:00Z', item('oat bar', '1 bar', 999, 9)),
    ]);
    expect(memory.get('bar oat')).toMatchObject({ from: 'edit', date: '2026-12-05', calories: 210, proteinG: 6 });
    const withFood = buildFoodMemory([src('food', '2026-01-01T00:00:00Z', item('oat bar', '1 bar (40 g)', 180, 4)), src('edit', '2026-12-05T00:00:00Z', item('oat bar', '1 bar', 210, 6))]);
    expect(withFood.get('bar oat')).toMatchObject({ from: 'food', calories: 180 });
  });
});

describe('the tie-break within a level (PM on #857)', () => {
  it('the later updatedAt, then the later index, then the higher row id, in either order', () => {
    const at = '2026-12-05T00:00:00Z';
    const a: MemorySource = { from: 'edit', updatedAt: at, rowId: 1, index: 0, item: item('oat bar', '1 bar', 200, 5) };
    const b: MemorySource = { from: 'edit', updatedAt: at, rowId: 1, index: 2, item: item('oat bar', '1 bar', 210, 6) };
    const c: MemorySource = { from: 'edit', updatedAt: at, rowId: 7, index: 0, item: item('oat bar', '1 bar', 220, 7) };
    expect(buildFoodMemory([a, b]).get('bar oat')?.calories).toBe(210);
    expect(buildFoodMemory([b, a]).get('bar oat')?.calories).toBe(210);
    expect(buildFoodMemory([a, c]).get('bar oat')?.calories).toBe(220);
    expect(buildFoodMemory([c, a]).get('bar oat')?.calories).toBe(220);
  });
});

describe('the note’s date (QA 2 via QA 3 on #877)', () => {
  it('is the source’s updatedAt day in the owner’s zone, UTC by default', () => {
    const source: MemorySource = { from: 'edit', updatedAt: '2026-12-18T02:52:00Z', item: item('oat bar', '1 bar', 200, 5) };
    expect(buildFoodMemory([source], 'America/Chicago').get('bar oat')?.date).toBe('2026-12-17');
    expect(buildFoodMemory([source]).get('bar oat')?.date).toBe('2026-12-18');
  });
});

describe('applyFoodMemory (§1, §3)', () => {
  const memory = buildFoodMemory([
    src('edit', '2026-12-12T08:00:00Z', item('greek yogurt', '150 g', 120, 15, { quantity: 150, unit: 'g' })),
    src('food', '2026-11-01T00:00:00Z', item('oat bar', '1 bar', 180, 4)),
    src('label', '2026-12-01T00:00:00Z', item('rice', '1 cup', 205, 4.3, { quantity: 1, unit: 'cup' })),
  ]);

  it('scales per unit across units of one dimension, and notes the model’s own numbers', () => {
    const { items, matched } = applyFoodMemory([item('greek yogurt', '200g', 150, 9, { quantity: 200, unit: 'g' })], memory);
    expect(items[0]).toMatchObject({ calories: 160, proteinG: 20, memory: { from: 'edit', date: '2026-12-12', estimate: { calories: 150, proteinG: 9 } } });
    expect(matched).toEqual([{ index: 0, from: 'edit', date: '2026-12-12' }]);
    const oz = applyFoodMemory([item('greek yogurt', '8 oz', 150, 9, { quantity: 8, unit: 'oz' })], memory).items[0];
    expect(oz.calories).toBe(181); // 226.796 g × 120/150
    expect(oz.proteinG).toBe(22.7);
  });

  it('a count scales by the count; a row with no amount uses a one-serving memory as is', () => {
    expect(applyFoodMemory([item('oat bars', '2 bars', 400, 2, { quantity: 2, unit: 'piece' })], memory).items[0]).toMatchObject({ calories: 360, proteinG: 8 });
    expect(applyFoodMemory([item('oat bar', 'one', 400, 2)], memory).items[0]).toMatchObject({ calories: 180, proteinG: 4 });
  });

  it('no match: units that don’t convert, a ratio outside 0.1–10×, a no-amount row against a measured memory, a different food', () => {
    const noMatch = [
      item('rice', '100g', 130, 2.7, { quantity: 100, unit: 'g' }),
      item('greek yogurt', '2000 g', 999, 99, { quantity: 2000, unit: 'g' }),
      item('greek yogurt', '10 g', 9, 1, { quantity: 10, unit: 'g' }),
      item('greek yogurt', 'a pot', 150, 9),
      item('chocolate oat bar', '1 bar', 250, 3, { quantity: 1, unit: 'piece' }),
    ];
    const { items, matched, nearMisses } = applyFoodMemory(noMatch, memory);
    expect(matched).toEqual([]);
    expect(items).toEqual(noMatch);
    // The rice units, the two ratios, the pot, and the one-token-apart bar
    expect(nearMisses).toBe(5);
  });

  it('the scale bounds are inclusive: exactly 10× and 0.1× match, 10.01× doesn’t', () => {
    const at = (g: number) => applyFoodMemory([item('greek yogurt', `${g} g`, 1, 1, { quantity: g, unit: 'g' })], memory).matched.length;
    expect(at(1500)).toBe(1);
    expect(at(15)).toBe(1);
    expect(at(1501.5)).toBe(0);
  });

  it('never replaces a fixed row, a declined row or a row already carrying a note', () => {
    const rows = [
      item('greek yogurt', '200 g', 150, 9, { quantity: 200, unit: 'g', fixed: 'hand' }),
      item('greek yogurt', '200 g', 150, 9, { quantity: 200, unit: 'g', fixed: 'label' }),
      item('greek yogurt', '200 g', 150, 9, { quantity: 200, unit: 'g', memoryDeclined: true }),
      item('greek yogurt', '200 g', 150, 9, { quantity: 200, unit: 'g', memory: { from: 'edit', date: '2026-12-01', estimate: { calories: 1, proteinG: 1 } } }),
    ];
    expect(applyFoodMemory(rows, memory).items).toEqual(rows);
  });

  it('rounds kcal half-up and protein to 0.1 g', () => {
    const m = buildFoodMemory([src('edit', '2026-12-01T00:00:00Z', item('soup', '100 ml', 45, 1.25, { quantity: 100, unit: 'ml' }))]);
    expect(applyFoodMemory([item('soup', '110 ml', 1, 1, { quantity: 110, unit: 'ml' })], m).items[0]).toMatchObject({ calories: 50, proteinG: 1.4 });
  });

  it('an empty memory changes nothing', () => {
    const rows = [item('greek yogurt', '200 g', 150, 9)];
    expect(applyFoodMemory(rows, new Map())).toEqual({ items: rows, matched: [], nearMisses: 0 });
  });
});

describe('changedRows (§4, "Fix this")', () => {
  it('only rows of a food that was there before, with different numbers', () => {
    const before = [item('toast', '2 slices', 160, 6), item('jam', '1 tbsp', 50, 0)];
    const after = [item('toast', '2 slices', 220, 8), item('jam', '1 tbsp', 50, 0), item('butter', '10 g', 72, 0)];
    expect([...changedRows(before, after)]).toEqual([0]);
  });
});
