/**
 * "About how much?" (docs/contracts/portion-questions.md): which rows ask, what an answer does to a
 * row, what a Save sends, and that the mark never travels into a copy.
 */
import type { MealItem } from '@/data/schema';
import { copiedMeal } from '@/features/meal/copyToToday';

import { answerItem, askAmount, buildUpdate, draftFrom, editItem, noGuess, parseDraft, type ItemDraft } from '../logic';

const RICE: MealItem = { name: 'Rice', portion: '1 bowl, assumed medium', calories: 300, proteinG: 6.2, amountGuess: true };
const CHICKEN: MealItem = { name: 'Chicken', portion: '150 g', calories: 248, proteinG: 46.5, quantity: 150, unit: 'g' };
const MEAL = { slot: 'dinner' as const, items: [RICE, CHICKEN], calories: 548, proteinG: 52.7 };

const parsed = (items: ItemDraft[]) => {
  const p = parseDraft({ ...draftFrom(MEAL), items });
  if (!p.ok) throw new Error(p.message);
  return p;
};

describe('which rows ask (§3: any flagged meal item)', () => {
  it('a guessed row asks only with the flag on', () => {
    const [rice, chicken] = draftFrom(MEAL).items;
    expect(askAmount(rice!, true)).toBe(true);
    expect(askAmount(rice!, false)).toBe(false);
    expect(askAmount(chicken!, true)).toBe(false);
  });

  it('a fixed row never carries the mark, even if a row says so', () => {
    const [rice] = draftFrom({ ...MEAL, items: [{ ...RICE, fixed: 'hand' }] }).items;
    expect(rice!.amountGuess).toBeUndefined();
    expect(askAmount(rice!, true)).toBe(false);
  });
});

describe('a Save', () => {
  it('sends the mark back on an untouched guessed row, so an edit elsewhere keeps the question', () => {
    const d = draftFrom(MEAL);
    const items = d.items.map((it, i) => (i === 1 ? editItem(it, { calories: '250', fixed: 'hand' }) : it));
    expect(parsed(items).items).toEqual([
      { name: 'Rice', portion: '1 bowl, assumed medium', calories: 300, proteinG: 6.2, amountGuess: true },
      { name: 'Chicken', portion: '150 g', calories: 250, proteinG: 46.5, quantity: 150, unit: 'g', fixed: 'hand' },
    ]);
  });

  it('a meal opened and saved untouched sends nothing', () => {
    const d = draftFrom(MEAL);
    expect(buildUpdate(MEAL, d, parsed(d.items))).toEqual({});
  });

  it('changing a guessed row by hand drops the mark (the server would too)', () => {
    const [rice] = draftFrom(MEAL).items;
    for (const patch of [{ calories: '350' }, { proteinG: '7' }, { portion: '2 bowls' }, { name: 'Brown rice' }]) {
      const it = editItem(rice!, patch);
      expect(it.amountGuess).toBeUndefined();
      expect(parsed([it]).items![0]).not.toHaveProperty('amountGuess');
    }
  });

  it('an edit that changes nothing on the row keeps the mark', () => {
    const [rice] = draftFrom(MEAL).items;
    expect(editItem(rice!, { calories: '300' }).amountGuess).toBe(true);
  });
});

describe('an answer (§2, the shared answerAmount, no model call)', () => {
  it('Small and Large scale the row, mark the portion, and clear the mark with null', () => {
    const [rice] = draftFrom(MEAL).items;
    const small = answerItem(rice!, 'small');
    expect(small).toMatchObject({ portion: '1 bowl, assumed medium (small)', calories: '180', proteinG: '3.7', amountGuess: null });
    const large = answerItem(rice!, 'large');
    expect(large).toMatchObject({ portion: '1 bowl, assumed medium (large)', calories: '450', proteinG: '9.3', amountGuess: null });
    expect(parsed([large]).items![0]).toEqual({ name: 'Rice', portion: '1 bowl, assumed medium (large)', calories: 450, proteinG: 9.3, amountGuess: null });
  });

  it('Medium keeps the numbers and sends null, the one way the server can tell it was answered', () => {
    const [rice] = draftFrom(MEAL).items;
    const medium = answerItem(rice!, 'medium');
    expect(medium).toMatchObject({ portion: RICE.portion, calories: '300', proteinG: '6.2', amountGuess: null });
    expect(askAmount(medium, true)).toBe(false);
    expect(parsed([medium]).items![0]).toEqual({ name: 'Rice', portion: RICE.portion, calories: 300, proteinG: 6.2, amountGuess: null });
  });

  it('scales the amount too, so a later amount edit starts from the right base', () => {
    const [bowl] = draftFrom({ ...MEAL, items: [{ ...RICE, quantity: 1, unit: 'cup' }] }).items;
    expect(answerItem(bowl!, 'small')).toMatchObject({ quantity: 0.6, unit: 'cup' });
  });

  it('a later hand edit of an answered row keeps the null, so the server still clears the mark', () => {
    const medium = answerItem(draftFrom(MEAL).items[0]!, 'medium');
    expect(editItem(medium, { calories: '320', fixed: 'hand' }).amountGuess).toBeNull();
  });
});

describe('copies never carry the mark (§3)', () => {
  it('noGuess strips it and leaves everything else', () => {
    expect(noGuess([RICE, CHICKEN])).toEqual([{ name: 'Rice', portion: '1 bowl, assumed medium', calories: 300, proteinG: 6.2 }, CHICKEN]);
    expect(noGuess(null)).toBeNull();
  });

  it('Log again and Copy day leave it behind', () => {
    const copy = copiedMeal({ description: 'Rice and chicken', items: [RICE, CHICKEN], calories: 548, proteinG: 52.7, source: 'ai', recipe: null, servings: 1, restaurantPortion: false, label: null, photoKind: null } as never);
    expect((copy.items as MealItem[])[0]).not.toHaveProperty('amountGuess');
    expect((copy.items as MealItem[])[1]).toEqual(CHICKEN);
  });
});
