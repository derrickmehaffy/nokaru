/**
 * Food memory (docs/contracts/food-memory.md §4): the app echoes a row's note as stored, drops it on
 * a hand edit, "Use estimate" sends the model's numbers with memoryDeclined, and `corrected` never
 * leaves the phone.
 */
import type { MealItem } from '@/data/schema';
import { pushData } from '@/data/sync';

import { answerItem, buildUpdate, draftFrom, editItem, memoryCount, parseDraft, takeEstimateRow, type ItemDraft } from '../logic';
import { memoryText } from '../MemoryNote';

const MEMORY = { from: 'edit' as const, date: '2026-03-04', estimate: { calories: 140, proteinG: 9.5 } };
const YOGURT: MealItem = { name: 'Plain yogurt cup', portion: '200 g', calories: 160, proteinG: 20, quantity: 200, unit: 'g', memory: MEMORY };
const TOAST: MealItem = { name: 'Toast', portion: '1 slice', calories: 80, proteinG: 3 };
const MEAL = { slot: 'breakfast' as const, items: [YOGURT, TOAST], calories: 240, proteinG: 23 };

const parsed = (items: ItemDraft[]) => {
  const p = parseDraft({ ...draftFrom(MEAL), items });
  if (!p.ok) throw new Error(p.message);
  return p;
};

describe('the note rides along', () => {
  it('an untouched meal sends nothing, and an edit elsewhere echoes the note unchanged', () => {
    const d = draftFrom(MEAL);
    expect(buildUpdate(MEAL, d, parsed(d.items))).toEqual({});
    const items = d.items.map((it, i) => (i === 1 ? editItem(it, { calories: '90', fixed: 'hand' }) : it));
    expect(parsed(items).items![0]).toEqual(YOGURT);
  });

  it('a hand edit of the row drops the note (the server does too)', () => {
    const [yogurt] = draftFrom(MEAL).items;
    const it = editItem(yogurt!, { calories: '170', fixed: 'hand' });
    expect(parsed([it]).items![0]).not.toHaveProperty('memory');
    expect(parsed([it]).items![0]).toHaveProperty('fixed', 'hand');
  });

  it('a fixed row never shows or sends a note, even if a row says so', () => {
    const [it] = draftFrom({ ...MEAL, items: [{ ...YOGURT, fixed: 'hand' }] }).items;
    expect(it!.memory).toBeUndefined();
    expect(memoryCount([{ ...YOGURT, fixed: 'label' }, TOAST])).toBe(0);
  });

  it('Today counts the rows using the user numbers', () => {
    expect(memoryCount(MEAL.items)).toBe(1);
    expect(memoryCount(null)).toBe(0);
  });
});

describe('"Use estimate"', () => {
  it('puts the model numbers back, not fixed, no note, memoryDeclined', () => {
    const next = takeEstimateRow(draftFrom(MEAL), 0)!;
    const p = parsed(next.items);
    expect(p.items![0]).toEqual({ name: 'Plain yogurt cup', portion: '200 g', calories: 140, proteinG: 9.5, quantity: 200, unit: 'g', memoryDeclined: true });
    expect(p).toMatchObject({ calories: 220, proteinG: 12.5 });
    expect(buildUpdate(MEAL, next, p)).toMatchObject({ calories: 220, proteinG: 12.5 });
  });

  it('does nothing on a row without a note or a fixed row', () => {
    expect(takeEstimateRow(draftFrom(MEAL), 1)).toBeNull();
    expect(takeEstimateRow(draftFrom(MEAL), 5)).toBeNull();
    expect(takeEstimateRow(draftFrom({ ...MEAL, items: [{ ...YOGURT, fixed: 'hand' }] }), 0)).toBeNull();
  });

  it('a declined row keeps saying so on later saves', () => {
    const d = draftFrom({ ...MEAL, items: [{ ...TOAST, memoryDeclined: true }] });
    expect(parsed(d.items).items![0]).toHaveProperty('memoryDeclined', true);
  });
});

describe('the line', () => {
  it('names the day, or My foods with no date', () => {
    expect(memoryText(MEMORY)).toBe('Using your numbers from Mar 4');
    expect(memoryText({ ...MEMORY, from: 'food' })).toBe('Using your numbers from My foods');
  });
});

describe('a push', () => {
  it('never sends corrected, and sends the note and memoryDeclined as they are', () => {
    const out = pushData('meal_entries', { items: [{ ...YOGURT, corrected: true }, { ...TOAST, memoryDeclined: true }] });
    const items = out.items as Record<string, unknown>[];
    expect(items[0]).not.toHaveProperty('corrected');
    expect(items[0]).toHaveProperty('memory', MEMORY);
    expect(items[1]).toHaveProperty('memoryDeclined', true);
  });
});

describe('row identity (the same index with the same shared food key, §4)', () => {
  it('a removed row before it moves the memory row, so its note is not sent', () => {
    const meal = { ...MEAL, items: [TOAST, YOGURT] };
    const d = draftFrom(meal);
    const items = [d.items[1]!];
    const update = buildUpdate(meal, { ...d, items }, parsed(items));
    expect((update.items as MealItem[])[0]).not.toHaveProperty('memory');
  });

  it('a renamed row loses its note; a case change does not', () => {
    const [yogurt] = draftFrom(MEAL).items;
    const renamed = [{ ...yogurt!, name: 'Greek yogurt' }];
    expect((buildUpdate(MEAL, draftFrom(MEAL), parsed(renamed)).items as MealItem[])[0]).not.toHaveProperty('memory');
    const cased = [{ ...yogurt!, name: 'plain Yogurt cup ' }];
    expect((buildUpdate(MEAL, draftFrom(MEAL), parsed(cased)).items as MealItem[])[0]).toHaveProperty('memory', MEMORY);
  });

  it('matches as the server does: the shared food key, so a plural or an accent keeps the note', () => {
    const [yogurt] = draftFrom(MEAL).items;
    for (const name of ['Plain yogurt cups', 'Cup of plain yogurt', 'plain yógurt cup']) {
      const row = [{ ...yogurt!, name }];
      expect((buildUpdate(MEAL, draftFrom(MEAL), parsed(row)).items as MealItem[])[0]).toHaveProperty('memory', MEMORY);
    }
  });

  it('memoryDeclined goes only on a row that had a note', () => {
    const d = draftFrom(MEAL);
    const items = d.items.map((it, i) => (i === 1 ? { ...it, memoryDeclined: true as const, calories: '81' } : it));
    expect((buildUpdate(MEAL, d, parsed(items)).items as MealItem[])[1]).not.toHaveProperty('memoryDeclined');
  });
});

describe('"About how much?" on a memory row', () => {
  it('Small or Large changes the numbers, so the note goes; Medium keeps it', () => {
    const [yogurt] = draftFrom({ ...MEAL, items: [{ ...YOGURT, amountGuess: true }] }).items;
    expect(answerItem(yogurt!, 'large').memory).toBeUndefined();
    // …and is a hand fix, as the server makes it (Server on #857)
    expect(answerItem(yogurt!, 'large').fixed).toBe('hand');
    expect(answerItem({ ...yogurt!, memory: undefined }, 'large').fixed ?? null).toBe(yogurt!.fixed ?? null);
    expect(answerItem(yogurt!, 'medium').memory).toEqual(MEMORY);
  });
});
