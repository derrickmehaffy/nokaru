/** Receipt photos (v1.5, docs/contracts/photo.md "Receipt photos"): the shared schemas and stripping. */
import { MealEntryInput, PhotoEstimate, PhotoKind, PhotoMode, stripIdentifiers } from '../../src/shared/schemas';

describe('stripIdentifiers (security’s cases on #364)', () => {
  it.each([
    ['Visa 1234 5678 9012 3456', 'Visa'],
    ['Card 1234-5678', 'Card'],
    ['Card ****1234', 'Card'],
    ['Card •••• 1234', 'Card'],
    ['XXXX1234', ''],
    ['Acct x1234', 'Acct'],
    ['Paid with card ending in 1234', 'Paid with card ending in'],
    ['Call us (555) 123-4567', 'Call us (555)'],
    ['Rewards #48213990', 'Rewards'],
    ['Fax 1234 5678', 'Fax'],
    ['Tel 555.123.4567', 'Tel'],
    ['Ordered 12/01/2026', 'Ordered'],
    // Security on #396: a unit word never shields an identifier
    ['Card 4111111111111111 g', 'Card g'],
    ['Loyalty 98765432 cal', 'Loyalty cal'],
    ['Acct 1234 5678 lb', 'Acct lb'],
    ['Phone 5551234567kcal', 'Phone kcal'],
    ['order 4567 oz', 'order oz'],
    ['Ref 1234.56 mg', 'Ref mg'],
  ])('%s → %s', (input, out) => {
    expect(stripIdentifiers(input)).toBe(out);
  });

  it.each(['#9 Italian Night Club', '8 in', '2 × Coke', 'Box 7', 'Combo 12', 'No onion, no mayo', 'About 1000 kcal', '12345 kcal in all', '1200 mg sodium', '1500 calories', 'about 1200 kcal', '1000 Calories', '2300 mg', '1200.5 kcal', '450 g', '16 oz', '12 lb'])('%s stays as it is', (text) => {
    expect(stripIdentifiers(text)).toBe(text);
  });
});

describe('the schemas', () => {
  const receipt = {
    kind: 'receipt',
    place: 'A sandwich shop',
    items: [{ name: '#9 Italian club, no onion, no mayo', portion: '8 in', calories: 640, proteinG: 31 }],
    calories: 640,
    proteinG: 31,
    confidence: 'medium',
    notes: null,
    range: { low: 512, high: 800 },
  } as const;

  it('mode receipt; kind receipt with place; unknown may say what was wanted', () => {
    expect(PhotoMode.parse('receipt')).toBe('receipt');
    expect(PhotoEstimate.parse(receipt)).toMatchObject({ kind: 'receipt', place: 'A sandwich shop' });
    expect(PhotoEstimate.parse({ ...receipt, place: null, range: undefined }).kind).toBe('receipt');
    expect(PhotoEstimate.parse({ kind: 'unknown', reason: 'A photo of a cat', wanted: 'receipt' })).toEqual({ kind: 'unknown', reason: 'A photo of a cat', wanted: 'receipt' });
    expect(PhotoEstimate.parse({ kind: 'unknown', reason: 'x' })).not.toHaveProperty('wanted');
  });

  it.each([
    ['a place over 80', { ...receipt, place: 'p'.repeat(81) }],
    ['no items', { ...receipt, items: [] }],
    ['an unknown wanted', { kind: 'unknown', reason: 'x', wanted: 'meal' }],
  ])('%s is refused', (_n, value) => {
    expect(PhotoEstimate.safeParse(value).success).toBe(false);
  });

  it('a meal entry may carry photoKind receipt; absent and null read as before; nothing else is a kind', () => {
    const meal = { clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f', eatenAt: '2026-12-01T12:00:00Z', localDate: '2026-12-01', slot: 'lunch', description: 'Sandwich', source: 'photo', calories: 640, proteinG: 31 } as const;
    expect(MealEntryInput.parse({ ...meal, photoKind: 'receipt' }).photoKind).toBe('receipt');
    expect(MealEntryInput.parse(meal)).not.toHaveProperty('photoKind');
    expect(MealEntryInput.parse({ ...meal, photoKind: null }).photoKind).toBeNull();
    expect(MealEntryInput.safeParse({ ...meal, photoKind: 'menu' }).success).toBe(false);
    expect(PhotoKind.options).toEqual(['receipt']);
  });
});
