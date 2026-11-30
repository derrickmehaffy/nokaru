import fs from 'node:fs';
import path from 'node:path';

import { convertQuantity, formatQuantity, parsePortion, scalePortion, type FoodUnitName, type MeasuredItem } from '@nokaru/shared';

/**
 * The shared food-units vectors (docs/contracts/meal-finetune.md §B), run in the app's own test
 * runtime (Hermes-like babel, the app's zod) against the same `@nokaru/shared` functions the
 * server tests. The file lives with the server fixtures; there is only one copy.
 */
const vectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', '..', 'server', 'tests', 'fixtures', 'food-units', 'food-units-vectors.json'), 'utf8'),
) as {
  parse: Array<{ input: string; expected: unknown }>;
  convert: Array<{ input: { quantity: number; from: string; to: string }; expected: unknown }>;
  scale: Array<{ input: { item: MeasuredItem; quantity: number; unit: string }; expected: unknown }>;
  format: Array<{ input: { quantity: number; unit: string }; expected: string }>;
};

describe('food-units vectors in the app', () => {
  it('has all 98 cases', () => {
    expect(vectors.parse.length + vectors.convert.length + vectors.scale.length + vectors.format.length).toBe(98);
  });
  it.each(vectors.parse.map((c) => [c.input, c] as const))('parsePortion(%j)', (_, c) => {
    expect(parsePortion(c.input)).toEqual(c.expected);
  });
  it.each(vectors.convert.map((c) => [JSON.stringify(c.input), c] as const))('convertQuantity(%s)', (_, c) => {
    expect(convertQuantity(c.input.quantity, c.input.from as FoodUnitName, c.input.to as FoodUnitName)).toEqual(c.expected);
  });
  it.each(vectors.scale.map((c) => [JSON.stringify(c.input), c] as const))('scalePortion(%s)', (_, c) => {
    expect(scalePortion(c.input.item, c.input.quantity, c.input.unit as FoodUnitName)).toEqual(c.expected);
  });
  it.each(vectors.format.map((c) => [JSON.stringify(c.input), c] as const))('formatQuantity(%s)', (_, c) => {
    expect(formatQuantity(c.input.quantity, c.input.unit as FoodUnitName)).toBe(c.expected);
  });
});
