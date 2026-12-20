import { labelTotals } from '../../src/shared/label';
import {
  EstimateError,
  LabelValues,
  MealEntry,
  MealEntryInput,
  MealSource,
  PhotoEstimate,
  PhotoMode,
  ScaleReading,
} from '../../src/shared/schemas';
import * as shared from '../../src/shared';

const label = { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, servingsEaten: 1 };

const entry = {
  clientId: '7c2f1a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b',
  eatenAt: '2026-11-28T14:05:00.000Z',
  localDate: '2026-11-28',
  slot: 'snack',
  description: 'Protein bar',
  source: 'label',
  label,
} as const;

describe('meal-entry photo fields', () => {
  it('sources include photo and label', () => {
    expect(MealSource.options).toEqual(expect.arrayContaining(['ai', 'recipe', 'saved', 'manual', 'photo', 'label']));
  });

  it('estimate errors include not_food', () => {
    expect(EstimateError.options).toContain('not_food');
  });

  it('a label entry parses, and label is optional and nullable', () => {
    expect(MealEntryInput.safeParse(entry).success).toBe(true);
    expect(MealEntryInput.safeParse({ ...entry, source: 'ai', label: undefined }).success).toBe(true);
    expect(MealEntryInput.safeParse({ ...entry, source: 'ai', label: null }).success).toBe(true);
  });

  it('hasPhoto and estimateExact are not client input: they are dropped', () => {
    const parsed = MealEntryInput.parse({ ...entry, hasPhoto: true, estimateExact: true });
    expect(parsed).not.toHaveProperty('hasPhoto');
    expect(parsed).not.toHaveProperty('estimateExact');
  });

  it('the server answer carries hasPhoto and estimateExact, false when absent', () => {
    const answer = {
      ...entry,
      documentId: 'abc123',
      deletedAt: null,
      updatedAt: '2026-11-28T14:05:01.000Z',
      estimateStatus: 'done',
      calories: 190,
      proteinG: 20,
    };
    expect(MealEntry.parse({ ...answer, hasPhoto: true, estimateExact: true })).toMatchObject({ hasPhoto: true, estimateExact: true });
    expect(MealEntry.parse(answer)).toMatchObject({ hasPhoto: false, estimateExact: false });
    expect(MealEntry.parse({ ...answer, hasPhoto: null, estimateExact: null })).toMatchObject({ hasPhoto: false, estimateExact: false });
  });
});

describe('LabelValues bounds', () => {
  it.each([
    ['kcalPerServing', -1],
    ['kcalPerServing', 5001],
    ['proteinPerServing', -0.1],
    ['proteinPerServing', 501],
    ['servingsEaten', 0],
    ['servingsEaten', 20.5],
    ['servingSize', ''],
    ['servingSize', 'x'.repeat(101)],
  ])('refuses %s = %p', (key, value) => {
    expect(LabelValues.safeParse({ ...label, [key]: value }).success).toBe(false);
  });

  it('accepts fractional servings and zero-calorie labels', () => {
    expect(LabelValues.safeParse({ ...label, servingsEaten: 1.5, kcalPerServing: 0 }).success).toBe(true);
  });
});

describe('labelTotals', () => {
  it('is exact: calories rounded to whole numbers, protein to 0.1 g', () => {
    expect(labelTotals({ ...label, servingsEaten: 1.5 }, 'Protein bar')).toEqual({
      items: [{ name: 'Protein bar', portion: '1.5 × 1 bar (40 g)', calories: 285, proteinG: 30 }],
      calories: 285,
      proteinG: 30,
    });
    expect(labelTotals({ servingSize: '2 tbsp', kcalPerServing: 95, proteinPerServing: 3.3, servingsEaten: 0.75 }, 'PB')).toMatchObject({
      calories: 71,
      proteinG: 2.5,
    });
  });

  it('scales with servings', () => {
    const one = labelTotals(label, 'Bar');
    const three = labelTotals({ ...label, servingsEaten: 3 }, 'Bar');
    expect(three.calories).toBe(one.calories * 3);
    expect(three.proteinG).toBe(one.proteinG * 3);
  });

  it('keeps the item name within the item schema', () => {
    expect(labelTotals(label, 'y'.repeat(500)).items[0].name).toHaveLength(200);
  });

  it('is exported from the shared entry point', () => {
    expect(shared.labelTotals).toBe(labelTotals);
  });
});

describe('PhotoEstimate', () => {
  const meal = {
    kind: 'meal',
    items: [{ name: 'Rice', portion: '1 cup', calories: 205, proteinG: 4.3 }],
    calories: 205,
    proteinG: 4.3,
    confidence: 'medium',
    notes: null,
  };

  it('modes are auto, meal, label, scale, (v1.5) receipt, (v1.6) recipe and (#952) package', () => {
    expect(PhotoMode.options).toEqual(['auto', 'meal', 'label', 'scale', 'receipt', 'recipe', 'package']);
  });

  it('a package read is its own answer type, never a PhotoEstimate kind (package-photos.md §2)', () => {
    expect(PhotoEstimate.safeParse({ kind: 'package', servingSize: '1 bar (40 g)', confidence: 'high', notes: null }).success).toBe(false);
  });

  it('is a union discriminated on kind', () => {
    expect(PhotoEstimate.safeParse(meal).success).toBe(true);
    expect(
      PhotoEstimate.safeParse({ kind: 'label', servingSize: '1 cup', kcalPerServing: 120, proteinPerServing: 8, confidence: 'high', notes: null }).success,
    ).toBe(true);
    expect(PhotoEstimate.safeParse({ kind: 'scale', value: 150.4, unit: 'lb', weightKg: 68.22, confidence: 'high', notes: null }).success).toBe(true);
    expect(PhotoEstimate.safeParse({ kind: 'unknown', reason: 'A photo of a cat' }).success).toBe(true);
    expect(PhotoEstimate.safeParse({ ...meal, kind: 'drink' }).success).toBe(false);
    expect(PhotoEstimate.safeParse({ kind: 'label', items: [] }).success).toBe(false);
  });
});

describe('ScaleReading', () => {
  it('accepts a weight the weight log can store', () => {
    expect(ScaleReading.safeParse({ value: 150.4, unit: 'lb', weightKg: 68.22, confidence: 'high', notes: null }).success).toBe(true);
    expect(ScaleReading.safeParse({ value: 68.22, unit: 'kg', weightKg: 68.22, confidence: 'low', notes: 'last digit unclear' }).success).toBe(true);
  });

  it.each([
    [{ value: 30, unit: 'lb', weightKg: 13.6 }],
    [{ value: 1000, unit: 'lb', weightKg: 453.6 }],
    [{ value: 15, unit: 'kg', weightKg: 15 }],
    [{ value: 90, unit: 'stone', weightKg: 571 }],
    // weightKg must match value and unit
    [{ value: 150, unit: 'lb', weightKg: 70 }],
  ])('refuses %p', (reading) => {
    expect(ScaleReading.safeParse({ confidence: 'high', notes: null, ...reading }).success).toBe(false);
  });
});
