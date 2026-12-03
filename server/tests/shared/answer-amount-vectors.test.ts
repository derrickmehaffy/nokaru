import fs from 'node:fs';
import path from 'node:path';

import { AMOUNT_FACTORS, AMOUNT_SIZES, answerAmount, MealItem, type AmountSize, type MeasuredItem } from '../../src/shared';

/**
 * The "About how much?" vectors (docs/contracts/portion-questions.md §2): one JSON file, run by the
 * server (here) and the app (app/src/features/meal/__tests__/answer-amount-vectors.test.ts) against
 * `answerAmount` in `@nokaru/shared`.
 */

type Item = { name: string; portion: string; calories: number; proteinG: number; quantity?: number; unit?: string; amountGuess?: true };
const vectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'portion-questions', 'answer-amount-vectors.json'), 'utf8'),
) as {
  version: string;
  contract: string;
  factors: Record<string, number>;
  answer: Array<{ note: string; input: { item: Item; size: string }; expected: Item }>;
};

describe('answer-amount vectors', () => {
  it('pins the contract and the factors', () => {
    expect(vectors.version).toBe('1.0');
    expect(vectors.contract).toBe('docs/contracts/portion-questions.md');
    expect(vectors.factors).toEqual({ small: 0.6, medium: 1, large: 1.5 });
    expect(AMOUNT_FACTORS).toEqual(vectors.factors);
    expect([...AMOUNT_SIZES]).toEqual(['small', 'medium', 'large']);
    expect(vectors.answer).toHaveLength(19);
  });

  it('covers every size, quantity and no quantity, and keeps the contract rounding', () => {
    expect(new Set(vectors.answer.map((c) => c.input.size))).toEqual(new Set(AMOUNT_SIZES));
    expect(vectors.answer.some((c) => c.input.item.quantity != null && c.expected.quantity != null && c.input.size !== 'medium')).toBe(true);
    expect(vectors.answer.some((c) => c.input.item.quantity == null)).toBe(true);
    for (const c of vectors.answer) {
      expect(Number.isInteger(c.expected.calories)).toBe(true);
      expect(Math.round(c.expected.proteinG * 10) / 10).toBe(c.expected.proteinG);
      if (c.expected.quantity != null) expect(Math.round(c.expected.quantity * 1000) / 1000).toBe(c.expected.quantity);
      expect(c.expected).not.toHaveProperty('amountGuess');
    }
  });

  it('every expected row is a valid MealItem', () => {
    for (const c of vectors.answer) expect(MealItem.safeParse(c.expected).success).toBe(true);
  });
});

describe('answerAmount passes every vector', () => {
  it.each(vectors.answer.map((c) => [c.note, c] as const))('%s', (_, c) => {
    expect(answerAmount(c.input.item as MeasuredItem, c.input.size as AmountSize)).toEqual(c.expected);
  });

  it('never changes the item it is given', () => {
    const item = { name: 'Rice', portion: '1 cup', calories: 200, proteinG: 4, quantity: 1, unit: 'cup' as const, amountGuess: true };
    const copy = structuredClone(item);
    answerAmount(item, 'large');
    expect(item).toEqual(copy);
  });

  it('keeps the other fields of the row', () => {
    expect(answerAmount({ name: 'Rice', portion: '1 cup', calories: 200, proteinG: 4, food: 'abc' }, 'small')).toEqual({ name: 'Rice', portion: '1 cup (small)', calories: 120, proteinG: 2.4, food: 'abc' });
  });
});

describe('MealItem.amountGuess (portion-questions.md §1)', () => {
  const row = { name: 'Rice', portion: '1 bowl, assumed medium', calories: 300, proteinG: 6 };
  it('takes true, absent, or null (clears on an update)', () => {
    expect(MealItem.parse({ ...row, amountGuess: true })).toEqual({ ...row, amountGuess: true });
    expect(MealItem.parse(row)).toEqual(row);
    expect(MealItem.parse({ ...row, amountGuess: null })).toEqual({ ...row, amountGuess: null });
  });
  it.each([false, 'true', 1, 0, {}, []])('refuses %j', (value) => {
    expect(MealItem.safeParse({ ...row, amountGuess: value }).success).toBe(false);
  });
});
