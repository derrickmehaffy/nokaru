/** Gym plates (docs/contracts/gym.md "Plates", v1.5): the shared schema. */
import { GymInput, GymPlates, PLATE_FAMILIES, sortedPlates } from '../../src/shared/schemas';

const plates = { unit: 'lb', available: [45, 25, 10, 5, 2.5], machines: { 'leg-press': { base: 90 }, 'leg-curl': { base: 0 } } } as const;

it('the six plate-loaded families', () => {
  expect(PLATE_FAMILIES).toEqual(['leg-press', 'chest-press', 'seated-row', 'shoulder-press', 'lat-pulldown', 'leg-curl']);
});

it('parses; machines default to {}; kg with 1.25 plates', () => {
  expect(GymPlates.parse(plates)).toEqual(plates);
  expect(GymPlates.parse({ unit: 'kg', available: [20, 1.25] }).machines).toEqual({});
});

it.each([
  ['an unknown unit', { ...plates, unit: 'st' }],
  ['a plate of 0', { ...plates, available: [0] }],
  ['a plate over 100', { ...plates, available: [100.25] }],
  ['a plate not a multiple of 0.25', { ...plates, available: [2.3] }],
  ['13 sizes', { ...plates, available: Array.from({ length: 13 }, (_, i) => i + 1) }],
  ['a repeated size', { ...plates, available: [45, 45] }],
  ['a base over 500', { ...plates, machines: { 'leg-press': { base: 500.5 } } }],
  ['a base not a multiple of 0.5', { ...plates, machines: { 'leg-press': { base: 90.25 } } }],
  ['a negative base', { ...plates, machines: { 'leg-press': { base: -5 } } }],
  ['a family that isn’t plate-loaded', { ...plates, machines: { cable: { base: 0 } } }],
  ['__proto__ as a family', JSON.parse('{"unit":"lb","available":[45],"machines":{"__proto__":{"base":1}}}')],
  ['constructor as a family', { ...plates, machines: { constructor: { base: 1 } } }],
  ['__proto__ and constructor as own keys of a JSON.parse’d body', JSON.parse('{"unit":"lb","available":[45],"machines":{"__proto__":{"base":0},"constructor":{"base":0}}}')],
  ['constructor as an own key of a JSON.parse’d body', JSON.parse('{"unit":"lb","available":[45],"machines":{"constructor":{"base":0}}}')],
  ['an extra key in a machine', { ...plates, machines: { 'leg-press': { base: 90, brand: 'x' } } }],
  ['an extra top-level key', { ...plates, counts: {} }],
])('%s is refused', (_n, value) => {
  expect(GymPlates.safeParse(value).success).toBe(false);
});

it('on a gym: optional and nullable; sortedPlates orders high to low', () => {
  const gym = { clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f', name: 'Downtown' };
  expect(GymInput.parse(gym)).not.toHaveProperty('plates');
  expect(GymInput.parse({ ...gym, plates: null }).plates).toBeNull();
  expect(GymInput.parse({ ...gym, plates }).plates).toEqual(plates);
  expect(sortedPlates([5, 45, 2.5, 25])).toEqual([45, 25, 5, 2.5]);
});
