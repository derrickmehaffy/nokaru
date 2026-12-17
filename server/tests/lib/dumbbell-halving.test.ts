/** lib/dumbbell-halving.ts's list and rules (1.9.1's weight convention), without a server. */
import { halveSets } from '../../src/lib/dumbbell-halving';
import { EQUIPMENT_DATA } from '../../src/shared/gym/equipment-data';
import { catalogEntry } from '../../src/shared/gym/library';
import { ONE_DUMBBELL_LIFTS, TWO_DUMBBELL_LIFTS, dumbbellBasis } from '../../src/shared/gym/weightBasis';

const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, ReadonlyArray<readonly [string, unknown]>>;
const DUMBBELL_LIFTS = Object.keys(REQUIREMENTS).filter((id) => REQUIREMENTS[id].some(([family]) => family === 'dumbbells'));

const CUTOFF = Date.parse('2026-12-20T12:00:00Z');
const BEFORE = Date.parse('2026-12-10T09:00:00Z');
const set = (over: Record<string, unknown>) => ({ exerciseId: 'db-bench', swapId: null, setIndex: 10, warmup: false, weight: 50, unit: 'lb', reps: 10, done: true, doneAt: null, hr: null, ...over });

describe('the dumbbell lists (shared/gym/weightBasis.ts)', () => {
  it('is every library dumbbell lift whose equipment is dumbbells (one in each hand), and none done with one dumbbell', () => {
    const fromLibrary = DUMBBELL_LIFTS.filter((id) => /^(dumbbells|two\b)/i.test(String(catalogEntry(id)?.equipment ?? ''))).sort();
    expect([...TWO_DUMBBELL_LIFTS].sort()).toEqual(fromLibrary);
    // Every library lift needing dumbbells is in exactly one list
    expect([...TWO_DUMBBELL_LIFTS, ...ONE_DUMBBELL_LIFTS].sort()).toEqual([...DUMBBELL_LIFTS].sort());
    for (const id of ONE_DUMBBELL_LIFTS) expect(String(catalogEntry(id)?.equipment)).toMatch(/^(one )?dumbbell\b(?!s)/);
    expect(TWO_DUMBBELL_LIFTS).toHaveLength(22);
    expect(ONE_DUMBBELL_LIFTS).toHaveLength(10);
    expect([dumbbellBasis('db-bench'), dumbbellBasis('goblet-squat'), dumbbellBasis('leg-press'), dumbbellBasis('glute-bridge')]).toEqual(['per_dumbbell', 'one_dumbbell', null, null]);
  });

  it('never names a barbell, machine or plate-loaded lift', () => {
    for (const id of TWO_DUMBBELL_LIFTS) expect(REQUIREMENTS[id].map(([family]) => family).filter((f) => f !== 'bench')).toEqual(['dumbbells']);
  });
});

describe('halveSets', () => {
  it('halves a two-dumbbell set logged before the cutoff, warm-ups too, to two decimals, in lb or kg', () => {
    const { sets, halved } = halveSets([set({ weight: 45 }), set({ warmup: true, setIndex: 0, weight: 25 }), set({ weight: 12.25, unit: 'kg', setIndex: 11 })], BEFORE, CUTOFF);
    expect(halved).toBe(3);
    expect((sets as Array<{ weight: number; unit: string }>).map((s) => [s.weight, s.unit])).toEqual([[22.5, 'lb'], [12.5, 'lb'], [6.13, 'kg']]);
  });

  it('goes by the lift done: a swap to a two-dumbbell lift is halved, a swap away from one is not', () => {
    expect(halveSets([set({ exerciseId: 'chest-press', swapId: 'db-bench' })], BEFORE, CUTOFF).halved).toBe(1);
    expect(halveSets([set({ exerciseId: 'db-bench', swapId: 'goblet-squat' })], BEFORE, CUTOFF).halved).toBe(0);
  });

  it.each([
    ['a one-dumbbell lift', { exerciseId: 'goblet-squat' }],
    ['a one-arm row', { exerciseId: 'db-row' }],
    ['a barbell lift', { exerciseId: 'barbell-back-squat' }],
    ['a stack machine', { exerciseId: 'leg-press' }],
    ['a set done after the cutoff', { doneAt: '2026-12-20T12:00:00.000Z' }],
  ])('leaves %s alone', (_name, over) => {
    const sets = [set(over)];
    expect(halveSets(sets, BEFORE, CUTOFF)).toEqual({ sets, halved: 0 });
  });

  it('a set without doneAt goes by the session’s start; without either it is left alone', () => {
    expect(halveSets([set({})], Date.parse('2026-12-21T09:00:00Z'), CUTOFF).halved).toBe(0);
    expect(halveSets([set({})], null, CUTOFF).halved).toBe(0);
    expect(halveSets([set({ doneAt: '2026-12-10T09:30:00.000Z' })], Date.parse('2026-12-21T09:00:00Z'), CUTOFF).halved).toBe(1);
  });

  it('anything that isn’t a set array is returned as it was', () => {
    for (const odd of [null, 'x', {}, [null, 'x', { exerciseId: 'db-bench', weight: 'heavy' }]]) expect(halveSets(odd, BEFORE, CUTOFF)).toEqual({ sets: odd, halved: 0 });
  });
});
