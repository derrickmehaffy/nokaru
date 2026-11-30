import fs from 'node:fs';
import path from 'node:path';

/**
 * The food-units vectors (docs/contracts/meal-finetune.md §B): one JSON file, run by the server and
 * the app against `parsePortion`, `convertQuantity`, `scalePortion` and `formatQuantity` in
 * `@nokaru/shared`. This file pins the fixture itself until those functions land; their own tests
 * then run every case below.
 */

const UNITS = ['g', 'kg', 'oz', 'lb', 'ml', 'l', 'fl_oz', 'cup', 'tbsp', 'tsp', 'scoop', 'serving', 'slice', 'piece'];

type Amount = { quantity: number; unit: string };
type Item = { name: string; portion: string; calories: number; proteinG: number; quantity?: number; unit?: string };
const vectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'food-units', 'food-units-vectors.json'), 'utf8'),
) as {
  version: string;
  contract: string;
  parse: Array<{ input: string; note?: string; expected: Amount | null }>;
  convert: Array<{ input: { quantity: number; from: string; to: string }; expected: number | null }>;
  scale: Array<{ input: { item: Item; quantity: number; unit: string }; note?: string; expected: Item | null }>;
  format: Array<{ input: Amount; expected: string }>;
};

describe('food-units vectors', () => {
  it('has every section, at the agreed size', () => {
    expect(vectors.version).toBe('1.0');
    expect(vectors.contract).toBe('docs/contracts/meal-finetune.md');
    expect([vectors.parse.length, vectors.convert.length, vectors.scale.length, vectors.format.length]).toEqual([48, 18, 17, 15]);
  });

  it('only uses the contract units', () => {
    const used = [
      ...vectors.parse.flatMap((c) => (c.expected ? [c.expected.unit] : [])),
      ...vectors.convert.flatMap((c) => [c.input.from, c.input.to]),
      ...vectors.scale.flatMap((c) => [c.input.unit, ...(c.input.item.unit ? [c.input.item.unit] : []), ...(c.expected?.unit ? [c.expected.unit] : [])]),
      ...vectors.format.map((c) => c.input.unit),
    ];
    expect(used.filter((u) => !UNITS.includes(u))).toEqual([]);
  });

  it('keeps expected numbers within the contract rounding', () => {
    for (const c of vectors.scale) {
      if (!c.expected) continue;
      expect(Number.isInteger(c.expected.calories)).toBe(true);
      expect(Math.round(c.expected.proteinG * 10) / 10).toBe(c.expected.proteinG);
      expect(Math.round((c.expected.quantity ?? 0) * 1000) / 1000).toBe(c.expected.quantity);
    }
    for (const c of vectors.parse) if (c.expected) expect(c.expected.quantity).toBeGreaterThan(0);
  });

  it('pins the oz rules: oz to oz is a ratio, oz to a volume is null', () => {
    const ozToCup = vectors.scale.find((c) => c.input.item.unit === 'oz' && c.input.unit === 'cup');
    expect(ozToCup?.expected).toBeNull();
    expect(vectors.scale.some((c) => c.input.item.unit === 'oz' && c.input.unit === 'oz' && c.expected)).toBe(true);
  });
});
