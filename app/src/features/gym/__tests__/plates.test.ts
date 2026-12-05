/**
 * Plate math (plates spec §4, PM rulings 2026-12-01): the logged weight is the total, sled included;
 * per side = (total − base) / 2, greedy from the largest plate; not exact → the nearest loadable at
 * or below, never above; below the sled → just the sled.
 */
import {
  DEFAULT_PLATES,
  diffText,
  gymPlatesOf,
  loadLine,
  loadLineSpoken,
  plateFamilyOf,
  platesPerSide,
  plateSetupFor,
  platesSpoken,
  platesText,
  type GymPlates,
} from '../plates';
import { GymPlates as SharedGymPlates, PLATE_FAMILIES } from '@nokaru/shared';

const LB = DEFAULT_PLATES.lb;
const KG = DEFAULT_PLATES.kg;

describe('platesPerSide: the spec vectors', () => {
  it('90 lb, base 0 → one 45 a side', () => {
    expect(platesPerSide({ total: 90, base: 0, available: LB })).toEqual({ perSide: [45], exact: true, loadable: 90 });
  });

  it('95 lb, base 0 → 45 + 2.5 a side', () => {
    expect(platesPerSide({ total: 95, base: 0, available: LB })).toEqual({ perSide: [45, 2.5], exact: true, loadable: 95 });
  });

  it('92.5 lb with 2.5 the smallest plate → not exact, closest 90 (never above)', () => {
    const r = platesPerSide({ total: 92.5, base: 0, available: LB });
    expect(r).toEqual({ perSide: [45], exact: false, loadable: 90 });
  });

  it('140 lb on a 50 lb sled → one 45 a side', () => {
    expect(platesPerSide({ total: 140, base: 50, available: LB })).toEqual({ perSide: [45], exact: true, loadable: 140 });
  });

  it('190 on a 90 sled → two 25s a side ("Sled 90 + 2×25 per side")', () => {
    const r = platesPerSide({ total: 190, base: 90, available: [25] });
    expect(r).toEqual({ perSide: [25, 25], exact: true, loadable: 190 });
    expect(loadLine(r, 90)).toBe('Sled 90 + 2×25 per side');
  });

  it('fills greedily from the largest, any number of each size', () => {
    expect(platesPerSide({ total: 300, base: 0, available: LB }).perSide).toEqual([45, 45, 45, 10, 5]);
    expect(platesPerSide({ total: 300, base: 0, available: LB }).exact).toBe(true);
  });
});

describe('platesPerSide: kg, including 1.25 plates', () => {
  it('62.5 kg, base 0 → 25 + 5 + 1.25', () => {
    expect(platesPerSide({ total: 62.5, base: 0, available: KG })).toEqual({ perSide: [25, 5, 1.25], exact: true, loadable: 62.5 });
  });

  it('2.5 kg → 1.25 a side', () => {
    expect(platesPerSide({ total: 2.5, base: 0, available: KG })).toEqual({ perSide: [1.25], exact: true, loadable: 2.5 });
  });

  it('103.75 kg on a 20 kg sled: 41.875 a side is not loadable; closest 102.5', () => {
    const r = platesPerSide({ total: 103.75, base: 20, available: KG });
    expect(r).toEqual({ perSide: [25, 15, 1.25], exact: false, loadable: 102.5 });
    expect(r.loadable).toBeLessThanOrEqual(103.75);
  });

  it('without 1.25s, 62.5 kg is not exact: closest 60', () => {
    expect(platesPerSide({ total: 62.5, base: 0, available: [25, 20, 15, 10, 5, 2.5] })).toEqual({ perSide: [25, 5], exact: false, loadable: 60 });
  });
});

describe('platesPerSide: the sled', () => {
  it('a weight below the sled: just the sled, not exact, loadable is the sled', () => {
    expect(platesPerSide({ total: 80, base: 90, available: LB })).toEqual({ perSide: [], exact: false, loadable: 90 });
  });

  it('exactly the sled: just the sled, exact', () => {
    expect(platesPerSide({ total: 90, base: 90, available: LB })).toEqual({ perSide: [], exact: true, loadable: 90 });
  });

  it('an unknown base (0) is treated as 0: plates only', () => {
    const r = platesPerSide({ total: 100, base: 0, available: LB });
    expect(r).toEqual({ perSide: [45, 5], exact: true, loadable: 100 });
    expect(loadLine(r, 0)).toBe('Plates only: 45 + 5 per side');
  });

  it('nothing to load with no sled: no plates', () => {
    expect(platesPerSide({ total: 0, base: 0, available: LB })).toEqual({ perSide: [], exact: true, loadable: 0 });
  });
});

describe('platesPerSide: floating point (worked in hundredths)', () => {
  it('2.5 + 1.25 sums never drift', () => {
    // 0.1 + 0.2 style: 3 × 1.25 + … would drift in floats
    const r = platesPerSide({ total: 7.5, base: 0, available: [1.25] });
    expect(r).toEqual({ perSide: [1.25, 1.25, 1.25], exact: true, loadable: 7.5 });
  });

  it('a sled of 22.5 and odd decimals', () => {
    expect(platesPerSide({ total: 32.5, base: 22.5, available: KG })).toEqual({ perSide: [5], exact: true, loadable: 32.5 });
    expect(platesPerSide({ total: 0.1 + 0.2 + 90, base: 0, available: LB })).toEqual({ perSide: [45], exact: false, loadable: 90 });
  });

  it('an odd remainder rounds the side down, never over the target (QA 1 follow-up 2 on #391)', () => {
    // 0.49 over the sled: 0.245 a side can't take a 0.25 plate. Rounding the side up would load 90.5.
    const r = platesPerSide({ total: 90.49, base: 90, available: [0.25] });
    expect(r).toEqual({ perSide: [], exact: false, loadable: 90 });
    expect(r.loadable).toBeLessThanOrEqual(90.49);
    // One hundredth more is a pair of 0.25s, still at or below.
    const up = platesPerSide({ total: 90.51, base: 90, available: [0.25] });
    expect(up).toEqual({ perSide: [0.25], exact: false, loadable: 90.5 });
    for (let h = 9000; h <= 9100; h++) {
      expect(platesPerSide({ total: h / 100, base: 90, available: [0.25] }).loadable).toBeLessThanOrEqual(h / 100);
    }
  });

  it('closest is the heaviest at or below the target, so Use never raises it; only below the sled is the sled above (PM)', () => {
    // At or below: 192.5 on a 90 sled with 25s → 190 (2.5 under)
    const under = platesPerSide({ total: 192.5, base: 90, available: [25] });
    expect(under).toEqual({ perSide: [25, 25], exact: false, loadable: 190 });
    expect(diffText(under.loadable, 192.5)).toBe('2.5 under');
    // Just above the sled but short of a pair: the sled alone, still at or below
    expect(platesPerSide({ total: 95, base: 90, available: [25] })).toEqual({ perSide: [], exact: false, loadable: 90 });
    // Below the sled: the lightest is the sled itself, above the target
    const below = platesPerSide({ total: 80, base: 90, available: [25] });
    expect(below).toEqual({ perSide: [], exact: false, loadable: 90 });
    expect(diffText(below.loadable, 80, 'lb')).toBe('10 pounds over');
    for (let w = 90; w <= 400; w += 2.5) expect(platesPerSide({ total: w, base: 90, available: [45, 25, 10, 5] }).loadable).toBeLessThanOrEqual(w);
  });

  it('every lb grid weight 0–600 on a 0, 45 or 47.5 sled: loadable never above, exact sums match', () => {
    for (const base of [0, 45, 47.5]) {
      for (let w = 0; w <= 600; w += 2.5) {
        const r = platesPerSide({ total: w, base, available: LB });
        const sum = Math.round((base + 2 * r.perSide.reduce((a, b) => a + b, 0)) * 100) / 100;
        expect(r.loadable).toBe(sum);
        if (w >= base) expect(r.loadable).toBeLessThanOrEqual(w);
        expect(r.exact).toBe(Math.round(r.loadable * 100) === Math.round(w * 100));
      }
    }
  });

  it('greedy falling short falls back to the best fill: 35s and 25s for 50 a side', () => {
    expect(platesPerSide({ total: 100, base: 0, available: [35, 25] })).toEqual({ perSide: [25, 25], exact: true, loadable: 100 });
  });

  it('no plates at all: only the sled', () => {
    expect(platesPerSide({ total: 100, base: 40, available: [] })).toEqual({ perSide: [], exact: false, loadable: 40 });
  });
});

describe('words', () => {
  it('shown: grouped, heaviest first', () => {
    expect(platesText([25, 25])).toBe('2×25');
    expect(platesText([45, 10])).toBe('45 + 10');
    expect(platesText([45, 45, 2.5])).toBe('2×45 + 2.5');
  });

  it('spoken: counts and units in words', () => {
    expect(platesSpoken([25, 25], 'lb')).toBe('two 25 pound plates');
    expect(platesSpoken([45, 10], 'lb')).toBe('one 45 pound plate and one 10 pound plate');
    expect(platesSpoken([20, 20, 5, 1.25], 'kg')).toBe('two 20 kilogram plates, one 5 kilogram plate and one 1.25 kilogram plate');
  });

  it('the main line, shown and spoken', () => {
    const sled = platesPerSide({ total: 190, base: 90, available: [25] });
    expect(loadLineSpoken(sled, 90, 'lb')).toBe('Sled 90 pounds. Per side: two 25 pound plates.');
    const only = platesPerSide({ total: 50, base: 0, available: [25] });
    expect(loadLine(only, 0)).toBe('Plates only: 25 per side');
    expect(loadLineSpoken(only, 0, 'lb')).toBe('Plates only. Per side: one 25 pound plate.');
    const just = platesPerSide({ total: 80, base: 90, available: [25] });
    expect(loadLine(just, 90)).toBe('Just the sled: 90');
    expect(loadLineSpoken(just, 90, 'kg')).toBe('Just the sled: 90 kilograms.');
  });

  it('the difference to the target, in words (PM), and spoken with the unit in words', () => {
    expect(diffText(187.5, 190)).toBe('2.5 under');
    expect(diffText(100, 90)).toBe('10 over');
    expect(diffText(187.5, 190, 'lb')).toBe('2.5 pounds under');
    expect(diffText(100, 90, 'kg')).toBe('10 kilograms over');
    expect(diffText(91, 90, 'lb')).toBe('1 pound over');
  });
});

describe('which machines', () => {
  it('six plate-loadable families', () => {
    expect([...PLATE_FAMILIES].sort()).toEqual(['chest-press', 'lat-pulldown', 'leg-curl', 'leg-press', 'seated-row', 'shoulder-press']);
  });

  it('maps the exercise shown to its family through the shared equipment data', () => {
    expect(plateFamilyOf('leg-press')).toBe('leg-press');
    expect(plateFamilyOf('seated-leg-curl')).toBe('leg-curl');
    expect(plateFamilyOf('lying-leg-curl')).toBe('leg-curl');
    expect(plateFamilyOf('lat-pulldown')).toBe('lat-pulldown');
    expect(plateFamilyOf('shoulder-press')).toBe('shoulder-press');
    // Swaps on dumbbells, cables, bands or bodyweight: none
    for (const id of ['goblet-squat', 'cable-row', 'band-row', 'box-squat-bw', 'assisted-pullup', 'db-shoulder-press', 'nope']) {
      expect(plateFamilyOf(id)).toBeNull();
    }
  });

  it('plateSetupFor: only a listed machine and plates on hand; another unit is flagged, not hidden', () => {
    const plates: GymPlates = { unit: 'lb', available: [45, 25], machines: { 'leg-press': { base: 90 } } };
    expect(plateSetupFor(plates, 'leg-press', 'lb')).toEqual({ family: 'leg-press', base: 90, available: [45, 25], unit: 'lb', unitMismatch: false });
    expect(plateSetupFor(plates, 'chest-press', 'lb')).toBeNull();
    expect(plateSetupFor(plates, 'goblet-squat', 'lb')).toBeNull();
    // The lift in kg, the plates in lb: the plates' unit, flagged (the sheet does no math).
    expect(plateSetupFor(plates, 'leg-press', 'kg')).toEqual({ family: 'leg-press', base: 90, available: [45, 25], unit: 'lb', unitMismatch: true });
    expect(plateSetupFor({ ...plates, available: [] }, 'leg-press', 'lb')).toBeNull();
    expect(plateSetupFor(null, 'leg-press', 'lb')).toBeNull();
  });
});

describe('gymPlatesOf', () => {
  const good = { unit: 'lb', available: [45, 25, 2.5], machines: { 'leg-press': { base: 90 }, 'leg-curl': { base: 0 } } };

  it('reads valid plate data from the gym row', () => {
    expect(gymPlatesOf({ name: 'Gym', plates: good })).toEqual(good);
    expect(gymPlatesOf({ plates: { unit: 'kg', available: [1.25] } })).toEqual({ unit: 'kg', available: [1.25], machines: {} });
  });

  it('null when absent or null', () => {
    expect(gymPlatesOf({ name: 'Gym', equipment: {} })).toBeNull();
    expect(gymPlatesOf({ plates: null })).toBeNull();
    expect(gymPlatesOf({ plates: undefined })).toBeNull();
    expect(gymPlatesOf(null)).toBeNull();
    expect(gymPlatesOf(undefined)).toBeNull();
    expect(gymPlatesOf('gym')).toBeNull();
  });

  it.each([
    ['unknown unit', { ...good, unit: 'stone' }],
    ['unknown key (strict)', { ...good, colour: 'red' }],
    ['a plate of 0', { ...good, available: [0] }],
    ['a plate over 100', { ...good, available: [100.25] }],
    ['a plate off the 0.25 grid', { ...good, available: [2.3] }],
    ['duplicate sizes', { ...good, available: [45, 45] }],
    ['more than 12 sizes', { ...good, available: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] }],
    ['a family that is not plate-loadable', { ...good, machines: { dumbbells: { base: 0 } } }],
    ['a base over 500', { ...good, machines: { 'leg-press': { base: 500.5 } } }],
    ['a negative base', { ...good, machines: { 'leg-press': { base: -5 } } }],
    ['a base off the 0.5 grid', { ...good, machines: { 'leg-press': { base: 90.25 } } }],
    ['an extra key on a machine (strict)', { ...good, machines: { 'leg-press': { base: 90, plates: 4 } } }],
    ['a string number', { ...good, available: ['45'] }],
    ['not an object', 'lots'],
  ])('null when invalid: %s', (_name, plates) => {
    expect(gymPlatesOf({ plates })).toBeNull();
  });

  it('reads through the shared schema (#377): the same answer as GymPlates.safeParse', () => {
    for (const plates of [good, { ...good, available: [2.3] }, JSON.parse('{"unit":"lb","available":[45],"machines":{"__proto__":{"base":0}}}')]) {
      expect(gymPlatesOf({ plates }) !== null).toBe(SharedGymPlates.safeParse(plates).success);
    }
  });

  describe('edge cases (QA 1), against the shared schema', () => {
    const withSizes = (available: unknown[]) => gymPlatesOf({ plates: { ...good, available } });
    const withBase = (base: unknown) => gymPlatesOf({ plates: { ...good, machines: { 'leg-press': { base } } } });
    const withMachines = (json: string) => gymPlatesOf({ plates: { ...good, machines: JSON.parse(json) } });

    it('plate sizes on 0.25 steps: 0.3 refused, 2.75 and 0.25 ok', () => {
      expect(withSizes([0.3])).toBeNull();
      expect(withSizes([2.6])).toBeNull();
      expect(withSizes([2.75])).not.toBeNull();
      expect(withSizes([0.25])).not.toBeNull();
      expect(withSizes([1.25, 0.75])).not.toBeNull();
    });

    it('12 sizes ok, 13 refused', () => {
      const twelve = Array.from({ length: 12 }, (_, i) => (i + 1) * 2.5);
      expect(withSizes(twelve)).not.toBeNull();
      expect(withSizes([...twelve, 45])).toBeNull();
    });

    it('duplicate sizes refused, also among others', () => {
      expect(withSizes([45, 25, 45])).toBeNull();
      expect(withSizes([2.5, 2.50])).toBeNull();
    });

    it('__proto__ and constructor machine keys refused (own keys, as JSON from the server makes them)', () => {
      expect(withMachines('{"__proto__":{"base":0}}')).toBeNull();
      expect(withMachines('{"constructor":{"base":0}}')).toBeNull();
      expect(withMachines('{"leg-press":{"base":90},"__proto__":{"base":0}}')).toBeNull();
      expect(withMachines('{"toString":{"base":0}}')).toBeNull();
      expect(gymPlatesOf({ plates: JSON.parse('{"unit":"lb","available":[45],"__proto__":{}}') })).toBeNull();
      expect(withMachines('{"leg-press":{"base":90}}')).not.toBeNull();
      expect(gymPlatesOf({ plates: { ...good, machines: null } })).toBeNull();
    });

    it('base on 0.5 steps (0.25 refused), 0 to 500', () => {
      expect(withBase(0.25)).toBeNull();
      expect(withBase(90.75)).toBeNull();
      expect(withBase(0.5)).not.toBeNull();
      expect(withBase(92.5)).not.toBeNull();
      expect(withBase(0)).not.toBeNull();
      expect(withBase(500)).not.toBeNull();
      expect(withBase(500.5)).toBeNull();
      expect(withBase(-0.5)).toBeNull();
      expect(withBase('90')).toBeNull();
      expect(withBase(Number.NaN)).toBeNull();
      expect(withBase(Infinity)).toBeNull();
    });
  });

  it('accepts the bounds', () => {
    expect(gymPlatesOf({ plates: { ...good, available: [100, 0.25] } })).not.toBeNull();
    expect(gymPlatesOf({ plates: { ...good, machines: { 'leg-press': { base: 500 } } } })).not.toBeNull();
    expect(gymPlatesOf({ plates: { unit: 'kg', available: KG, machines: {} } })).not.toBeNull();
    expect(gymPlatesOf({ plates: { unit: 'lb', available: LB, machines: {} } })).not.toBeNull();
  });
});
