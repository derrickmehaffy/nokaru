/** The barcode lookup's shared schemas (docs/contracts/foods-barcode.md §1, §4). */
import { BarcodeLookupInput, BarcodeLookupResult, MyFood, MyFoodInput, isValidGtin, toGtin14 } from '../../src/shared/schemas';

describe('GTIN', () => {
  it.each(['0016000275287', '016000275287', '96385074', '4006381333931', '10614141000415', '00000000000000'])('%s is valid', (code) => {
    expect(isValidGtin(code)).toBe(true);
  });

  it.each([
    ['a bad check digit', '0016000275288'],
    ['9 digits', '123456789'],
    ['10 digits', '1234567895'],
    ['11 digits', '12345678905'],
    ['15 digits', '100614141000415'],
    ['a letter', '001600027528X'],
    ['a space', '0016000 275287'],
    ['a sign', '+016000275287'],
    ['empty', ''],
  ])('%s is not', (_n, code) => {
    expect(isValidGtin(code)).toBe(false);
  });

  it('toGtin14 left-pads, so 8, 12, 13 and 14 digits of one product share a key', () => {
    expect(toGtin14('016000275287')).toBe('00016000275287');
    expect(toGtin14('0016000275287')).toBe('00016000275287');
    expect(toGtin14('00016000275287')).toBe('00016000275287');
    expect(toGtin14('96385074')).toBe('00000096385074');
  });
});

describe('BarcodeLookupInput', () => {
  it('a GTIN only; no other key', () => {
    expect(BarcodeLookupInput.safeParse({ code: '0016000275287' }).success).toBe(true);
    for (const body of [{ code: '0016000275288' }, { code: 16000275287 }, { code: '0016000275287', extra: 1 }, {}]) {
      expect(BarcodeLookupInput.safeParse(body).success).toBe(false);
    }
  });
});

describe('BarcodeLookupResult', () => {
  const found = {
    found: true,
    barcode: '0016000275287',
    name: 'Cheerios',
    brand: 'General Mills',
    servingSize: '39 g',
    servingQuantityG: 39,
    per100g: { kcal: 359, proteinG: 7.7, nutrients: { fatG: 6.4, carbsG: 74, sugarG: 3.6, fibreG: 10, sodiumMg: 460 } },
    perServing: { kcal: 140, proteinG: 3, nutrients: { fatG: 2.5 } },
    complete: true,
    source: { name: 'Open Food Facts', licence: 'ODbL', url: 'https://world.openfoodfacts.org/product/0016000275287' },
    fetchedOn: '2026-12-01',
  };

  it('a found product, and one with nothing per serving, parse', () => {
    expect(BarcodeLookupResult.parse(found)).toEqual(found);
    expect(BarcodeLookupResult.safeParse({ ...found, perServing: null, servingSize: null, servingQuantityG: null, brand: null }).success).toBe(true);
    expect(BarcodeLookupResult.safeParse({ ...found, per100g: { kcal: null, proteinG: null, nutrients: {} } }).success).toBe(true);
  });

  it('not found parses', () => {
    expect(BarcodeLookupResult.parse({ found: false, barcode: '0016000275287' })).toEqual({ found: false, barcode: '0016000275287' });
    expect(BarcodeLookupResult.safeParse({ found: false, barcode: 'x' }).success).toBe(false);
  });

  it.each([
    ['per 100 g over 900 kcal', { per100g: { ...found.per100g, kcal: 901 } }],
    ['a nutrient key outside the set', { per100g: { ...found.per100g, nutrients: { saltG: 1 } } }],
    ['another source', { source: { ...found.source, name: 'USDA' } }],
    ['a time instead of a day', { fetchedOn: '2026-12-01T12:00:00Z' }],
    ['an empty name', { name: '' }],
    ['a barcode that isn’t a GTIN', { barcode: '0016000275288' }],
    ['a source on another scheme', { source: { ...found.source, url: 'javascript:alert(1)' } }],
    ['a source on another host', { source: { ...found.source, url: 'https://evil.example/product/0016000275287' } }],
    ['a source path that isn’t a product', { source: { ...found.source, url: 'https://world.openfoodfacts.org/product/0016000275287/../x' } }],
  ])('%s is refused', (_n, over) => {
    expect(BarcodeLookupResult.safeParse({ ...found, ...over }).success).toBe(false);
  });
});

describe('barcode and dataSource on My foods', () => {
  const food = { clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f', name: 'Cheerios', servingSize: '39 g', kcalPerServing: 140, proteinPerServing: 3, source: 'label' };

  it('optional and nullable; a valid GTIN and openfoodfacts only', () => {
    expect(MyFoodInput.safeParse(food).success).toBe(true);
    expect(MyFoodInput.safeParse({ ...food, barcode: '0016000275287', dataSource: 'openfoodfacts' }).success).toBe(true);
    expect(MyFoodInput.safeParse({ ...food, barcode: null, dataSource: null }).success).toBe(true);
    expect(MyFoodInput.safeParse({ ...food, barcode: '0016000275288' }).success).toBe(false);
    expect(MyFoodInput.safeParse({ ...food, barcode: '0016000275287', dataSource: 'usda' }).success).toBe(false);
  });

  it('a pulled food with them parses, and one from an older server without them', () => {
    const row = { ...food, documentId: 'd1', updatedAt: '2026-12-01T12:00:00.000Z', deletedAt: null };
    expect(MyFood.parse({ ...row, barcode: '0016000275287', dataSource: 'openfoodfacts' })).toMatchObject({ barcode: '0016000275287' });
    expect(MyFood.parse(row).barcode).toBeUndefined();
  });
});
