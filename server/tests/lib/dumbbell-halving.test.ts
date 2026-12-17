/** lib/dumbbell-halving.ts's list and rules (1.9.1's weight convention), without a server. */
import { BARBELL_BENCH_OFFERED_AT, halveSets } from '../../src/lib/dumbbell-halving';
import { EQUIPMENT_DATA } from '../../src/shared/gym/equipment-data';
import { catalogEntry } from '../../src/shared/gym/library';
import { ONE_DUMBBELL_LIFTS, TWO_DUMBBELL_LIFTS, dumbbellBasis } from '../../src/shared/gym/weightBasis';

const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, ReadonlyArray<readonly [string, unknown]>>;
const DUMBBELL_LIFTS = Object.keys(REQUIREMENTS).filter((id) => REQUIREMENTS[id].some(([family]) => family === 'dumbbells'));

const CUTOFF = Date.parse('2026-12-20T12:00:00Z');
const BEFORE = Date.parse('2026-12-10T09:00:00Z');
const AFTER_BARBELL_BENCH = Date.parse('2026-12-17T03:00:00Z');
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
    expect(halveSets([set({ exerciseId: 'chest-press', swapId: 'incline-db-press' })], BEFORE, CUTOFF).halved).toBe(1);
    expect(halveSets([set({ exerciseId: 'chest-press', swapId: 'db-bench' })], AFTER_BARBELL_BENCH, CUTOFF).halved).toBe(1);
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
    expect(halveSets(sets, BEFORE, CUTOFF)).toEqual({ sets, halved: 0, relabelled: 0 });
  });

  it('a set without doneAt goes by the session’s start; without either it is left alone', () => {
    expect(halveSets([set({})], Date.parse('2026-12-21T09:00:00Z'), CUTOFF).halved).toBe(0);
    expect(halveSets([set({})], null, CUTOFF).halved).toBe(0);
    expect(halveSets([set({ doneAt: '2026-12-10T09:30:00.000Z' })], Date.parse('2026-12-21T09:00:00Z'), CUTOFF).halved).toBe(1);
  });

  it('anything that isn’t a set array is returned as it was', () => {
    for (const odd of [null, 'x', {}, [null, 'x', { exerciseId: 'db-bench', weight: 'heavy' }]]) expect(halveSets(odd, BEFORE, CUTOFF)).toEqual({ sets: odd, halved: 0, relabelled: 0 });
  });
});

describe('bench sets from before barbell bench was a chest-press swap (#810)', () => {
  const bench = (over: Record<string, unknown> = {}) => set({ exerciseId: 'chest-press', swapId: 'db-bench', weight: 135, ...over });
  type Out = Array<{ exerciseId: string; swapId: string | null; weight: number; warmup: boolean }>;

  it('is #810’s merge time', () => {
    expect(new Date(BARBELL_BENCH_OFFERED_AT).toISOString()).toBe('2026-12-17T01:41:37.000Z');
  });

  it('relabels a chest-press slot’s db-bench set to barbell bench, weight unchanged and not halved, warm-ups too', () => {
    const { sets, halved, relabelled } = halveSets([bench({ setIndex: 0, warmup: true, weight: 95 }), bench(), set({ setIndex: 12, weight: 70 })], BEFORE, CUTOFF);
    expect([halved, relabelled]).toEqual([1, 2]);
    expect((sets as Out).map((s) => [s.exerciseId, s.swapId, s.weight, s.warmup])).toEqual([
      ['chest-press', 'barbell-bench-press', 95, true],
      ['chest-press', 'barbell-bench-press', 135, false],
      ['db-bench', null, 35, false],
    ]);
  });

  it('goes by the session’s start: a session from after #810 is halved as db-bench; just before, relabelled', () => {
    expect(halveSets([bench()], AFTER_BARBELL_BENCH, CUTOFF)).toMatchObject({ halved: 1, relabelled: 0 });
    expect(halveSets([bench()], BARBELL_BENCH_OFFERED_AT, CUTOFF)).toMatchObject({ halved: 1, relabelled: 0 });
    expect(halveSets([bench()], BARBELL_BENCH_OFFERED_AT - 1, CUTOFF)).toMatchObject({ halved: 0, relabelled: 1 });
    // A set's doneAt after #810 doesn't move a session that started before it
    expect(halveSets([bench({ doneAt: '2026-12-17T02:00:00.000Z' })], BARBELL_BENCH_OFFERED_AT - 60_000, CUTOFF)).toMatchObject({ halved: 0, relabelled: 1 });
  });

  it('without a session start, the set’s doneAt; with neither, the set is left as it was', () => {
    expect(halveSets([bench({ doneAt: '2026-12-10T09:30:00.000Z' })], null, CUTOFF)).toMatchObject({ halved: 0, relabelled: 1 });
    const alone = [bench()];
    expect(halveSets(alone, null, CUTOFF)).toEqual({ sets: alone, halved: 0, relabelled: 0 });
  });

  it.each([
    ['db-bench as its own slot', { exerciseId: 'db-bench', swapId: null }],
    ['db-bench swapped into another slot', { exerciseId: 'incline-db-press', swapId: 'db-bench' }],
  ])('halves %s as before', (_name, over) => {
    const { sets, halved, relabelled } = halveSets([bench(over)], BEFORE, CUTOFF);
    expect([halved, relabelled]).toEqual([1, 0]);
    expect((sets as Out)[0]).toMatchObject({ swapId: over.swapId, weight: 67.5 });
  });
});
