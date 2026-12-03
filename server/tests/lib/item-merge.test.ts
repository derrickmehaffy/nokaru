/** The §E item merge (docs/contracts/meal-finetune.md): what a PUT that leaves out the new fields keeps. */
import { limitAmountGuesses, MAX_AMOUNT_GUESSES, mergeItems, tidyItem, type Item } from '../../src/lib/item-merge';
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

describe('amountGuess (portion-questions.md §3): kept or cleared, never added', () => {
  const guessed: Item = { name: 'Pasta', portion: '1 plate, assumed medium', calories: 600, proteinG: 21, amountGuess: true };
  const plain: Item = { name: 'Salad', portion: '1 bowl', calories: 150, proteinG: 4 };
  it('left out (an older app): the match keeps it', () => {
    expect(mergeItems([bare(guessed)], [guessed])).toEqual([guessed]);
  });
  it('true: kept on a match that has it', () => {
    expect(mergeItems([guessed], [guessed])).toEqual([guessed]);
  });
  it('true never adds: not on a match without it, not with no match, not with nothing stored', () => {
    expect(mergeItems([{ ...plain, amountGuess: true }], [plain])).toEqual([plain]);
    expect(mergeItems([{ ...plain, amountGuess: true }], [guessed])).toEqual([plain]);
    expect(mergeItems([{ ...plain, amountGuess: true }], null)).toEqual([plain]);
  });
  it('null clears it (Medium)', () => {
    expect(mergeItems([{ ...guessed, amountGuess: null }], [guessed])).toEqual([bare(guessed)]);
  });
  it('a changed portion (Small, Large) makes no match, so it goes', () => {
    const small = { ...bare(guessed), portion: '1 plate, assumed medium (small)', calories: 360, proteinG: 12.6 };
    expect(mergeItems([{ ...small, amountGuess: true }], [guessed])).toEqual([small]);
  });
  it('a hand edit drops it: fixed hand sent, or numbers changed with fixed left out', () => {
    expect(mergeItems([{ ...guessed, fixed: 'hand' }], [guessed])).toEqual([{ ...bare(guessed), fixed: 'hand' }]);
    expect(mergeItems([{ ...bare(guessed), calories: 500 }], [guessed])).toEqual([{ ...bare(guessed), calories: 500, fixed: 'hand' }]);
  });
  it('stale (QA 3): changed numbers with the same name and portion drop it, left out or true, fixed or not', () => {
    // an older app's calorie edit: §E makes it a hand row
    expect(mergeItems([{ ...bare(guessed), calories: 650 }], [guessed])).toEqual([{ ...bare(guessed), calories: 650, fixed: 'hand' }]);
    // "I'll type it" with the portion text unchanged
    expect(mergeItems([{ ...guessed, calories: 520, proteinG: 18, quantity: 250, unit: 'g', fixed: 'hand' }], [guessed])).toEqual([{ ...bare(guessed), calories: 520, proteinG: 18, quantity: 250, unit: 'g', fixed: 'hand' }]);
    // changed numbers with fixed sent as null and true sent: still dropped
    expect(mergeItems([{ ...guessed, proteinG: 22, fixed: null }], [guessed])).toEqual([{ ...bare(guessed), proteinG: 22 }]);
    // the same numbers but fixed sent: dropped
    expect(mergeItems([{ ...guessed, fixed: 'hand' }], [guessed])[0]).not.toHaveProperty('amountGuess');
  });
  it('tidyItem keeps only true', () => {
    expect(tidyItem(guessed)).toEqual(guessed);
    expect(tidyItem({ ...guessed, amountGuess: null })).toEqual(bare(guessed));
  });
});

describe('limitAmountGuesses (portion-questions.md §1, the code limits)', () => {
  const row = (name: string, calories: number, over: Partial<Item> = {}): Item => ({ name, portion: '1', calories, proteinG: 1, amountGuess: true, ...over });
  const flagged = (items: Item[]) => items.filter((i) => i.amountGuess === true).map((i) => i.name);
  it(`at most ${MAX_AMOUNT_GUESSES}: the most calories keep it, ties broken by order`, () => {
    expect(MAX_AMOUNT_GUESSES).toBe(3);
    const items = [row('a', 50), row('b', 400), row('c', 200), row('d', 200), row('e', 300)];
    const out = limitAmountGuesses(items);
    expect(flagged(out)).toEqual(['b', 'c', 'e']);
    // the dropped rows carry no key at all, and the order of the rows is unchanged
    expect(out.map((i) => i.name)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(out[3]).not.toHaveProperty('amountGuess');
    expect(out[0]).not.toHaveProperty('amountGuess');
  });
  it('3 or fewer: all kept', () => {
    expect(flagged(limitAmountGuesses([row('a', 1), row('b', 2), row('c', 3)]))).toEqual(['a', 'b', 'c']);
  });
  it('never on a fixed row, and a fixed row does not use up the limit', () => {
    const out = limitAmountGuesses([row('hand', 900, { fixed: 'hand' }), row('label', 800, { fixed: 'label' }), row('a', 10), row('b', 20), row('c', 30)]);
    expect(flagged(out)).toEqual(['a', 'b', 'c']);
    expect(out[0]).not.toHaveProperty('amountGuess');
  });
  it('none: on no row (a label-exact meal, a receipt, a saved meal)', () => {
    expect(flagged(limitAmountGuesses([row('a', 1), row('b', 2)], { none: true }))).toEqual([]);
  });
  it.each([false, 'true', 1, null, {}])('a non-literal value (%j) is dropped', (value) => {
    const out = limitAmountGuesses([row('a', 1, { amountGuess: value as never })]);
    expect(out[0]).not.toHaveProperty('amountGuess');
  });
  it('never changes the rows it is given', () => {
    const items = [row('a', 1), row('b', 2), row('c', 3), row('d', 4)];
    limitAmountGuesses(items, { none: true });
    expect(flagged(items)).toEqual(['a', 'b', 'c', 'd']);
  });
});
