/**
 * Muscle groups and weekly sets per muscle (P5; docs/reference/muscle-map.md, the design's §1).
 */
import { COUNTED_MUSCLE_GROUPS, EXERCISE_LIBRARY, MUSCLE_GROUPS, muscleMapFor, weeklySetsByMuscle, type SetsSession } from '../../src/shared/gym';

type Set = SetsSession['sets'][number];
const set = (exerciseId: string, over: Partial<Set> = {}): Set => ({ exerciseId, swapId: null, done: true, warmup: false, ...over });
const session = (localDate: string, sets: Set[], deletedAt: string | null = null): SetsSession => ({ localDate, deletedAt, sets });
const MON = '2026-11-30';
const SUN = '2026-12-06';
const week = (sessions: SetsSession[]) => weeklySetsByMuscle(sessions, MON, SUN);
const setsOf = (result: ReturnType<typeof week>) => Object.fromEntries(result.groups.map((g) => [g.group, g.sets]));

describe('the groups', () => {
  it('fifteen ids in display order; core is a group but never counted', () => {
    expect(MUSCLE_GROUPS).toEqual(['back', 'lower_back', 'chest', 'front_shoulders', 'side_shoulders', 'rear_shoulders', 'biceps', 'triceps', 'forearms', 'quads', 'glutes', 'hamstrings', 'inner_thighs', 'calves', 'core']);
    expect(COUNTED_MUSCLE_GROUPS).toEqual(MUSCLE_GROUPS.slice(0, 14));
  });
});

describe('the library’s muscle maps (muscle-map §2)', () => {
  const all = EXERCISE_LIBRARY.exercises.flatMap((e) => [e, ...e.swaps]);

  it('every main exercise and swap has one: a primary group, known groups only, never core, no group twice', () => {
    expect(all).toHaveLength(24);
    for (const e of all) {
      const map = muscleMapFor(e.id)!;
      expect(map).toEqual(e.muscleMap);
      expect(map.primary.length).toBeGreaterThan(0);
      const groups = [...map.primary, ...map.secondary];
      for (const g of groups) expect(COUNTED_MUSCLE_GROUPS).toContain(g);
      expect(new Set(groups).size).toBe(groups.length);
    }
  });

  it('catalogue lifts have maps too, and a by-ref id keeps the main exercise’s map', () => {
    expect(EXERCISE_LIBRARY.catalog).toHaveLength(135);
    for (const e of EXERCISE_LIBRARY.catalog) {
      expect(muscleMapFor(e.id)).toEqual(e.muscleMap);
      const groups = [...e.muscleMap.primary, ...e.muscleMap.secondary];
      for (const g of groups) expect(MUSCLE_GROUPS).toContain(g);
      expect(new Set(groups).size).toBe(groups.length);
    }
    expect(muscleMapFor('db-lateral-raise')).toEqual({ primary: ['side_shoulders'], secondary: [] });
    expect(muscleMapFor('standing-calf-raise')).toEqual({ primary: ['calves'], secondary: [] });
    expect(muscleMapFor('wrist-curl')).toEqual({ primary: ['forearms'], secondary: [] });
    expect(muscleMapFor('back-extension')).toEqual({ primary: ['lower_back', 'glutes'], secondary: ['hamstrings'] });
    expect(muscleMapFor('leg-press')).toEqual(EXERCISE_LIBRARY.exercises.find((e) => e.id === 'leg-press')!.muscleMap);
  });

  it('a logged catalogue lift counts toward its groups, not other', () => {
    const result = weeklySetsByMuscle([session('2026-01-05', [set('db-lateral-raise')])], '2026-01-05', '2026-01-11');
    expect(result.other).toBe(0);
    expect(result.groups.find((g) => g.group === 'side_shoulders')!.sets).toBe(1);
  });

  it.each([
    ['leg-press', ['quads'], ['glutes', 'inner_thighs']],
    ['chest-press', ['chest'], ['front_shoulders', 'triceps']],
    ['seated-row', ['back'], ['rear_shoulders', 'biceps']],
    ['lat-pulldown', ['back'], ['biceps', 'rear_shoulders']],
    ['seated-leg-curl', ['hamstrings'], []],
    ['shoulder-press', ['front_shoulders'], ['triceps', 'chest']],
    // The three marked weightings the PM accepted
    ['db-pullover', ['back'], ['chest']],
    ['db-rdl', ['hamstrings', 'glutes'], []],
    ['glute-bridge', ['glutes'], ['hamstrings']],
    ['high-incline-db-press', ['front_shoulders'], ['chest', 'triceps']],
  ])('%s', (id, primary, secondary) => {
    expect(muscleMapFor(id)).toEqual({ primary, secondary });
  });

  it('an id the library doesn’t have: null', () => {
    expect(muscleMapFor('my-custom-curl')).toBeNull();
    expect(muscleMapFor('warmup-bike')).toBeNull();
  });
});

describe('weeklySetsByMuscle', () => {
  it('every counted group is present, zeros included, never core; an empty week is all zero', () => {
    const empty = week([]);
    expect(empty.groups.map((g) => g.group)).toEqual(COUNTED_MUSCLE_GROUPS);
    expect(empty.groups.every((g) => g.sets === 0 && g.exercises.length === 0)).toBe(true);
    expect(empty.other).toBe(0);
    expect(empty.coreOnly).toBe(0);
  });

  it('a lift that trains only core counts in coreOnly, never in a group or in other', () => {
    const r = week([session(MON, [set('dead-bug'), set('crunch'), set('crunch', { warmup: true }), set('my-custom-curl')])]);
    expect(r.coreOnly).toBe(2);
    expect(r.other).toBe(1);
    expect(r.groups.every((g) => g.sets === 0)).toBe(true);
    // A lift with core and a counted group (bird dog: core; glutes, lower back) counts in those groups, not in coreOnly
    const mixed = week([session(MON, [set('bird-dog')])]);
    expect(mixed.coreOnly).toBe(0);
    expect(setsOf(mixed)).toMatchObject({ glutes: 0.5, lower_back: 0.5 });
  });

  // QA 3's surviving mutant on #769: an empty map trains nothing, so it is other, not core-only
  // ([].every(...) is true, so without the guard it would land in coreOnly)
  it('a lift whose map is empty (no primary, no secondary) counts in other, never in coreOnly', () => {
    let weekly: typeof weeklySetsByMuscle = weeklySetsByMuscle;
    jest.isolateModules(() => {
      jest.doMock('../../src/shared/gym/library', () => {
        const actual = jest.requireActual<typeof import('../../src/shared/gym/library')>('../../src/shared/gym/library');
        const lib = actual.EXERCISE_LIBRARY;
        const blank = { ...lib.catalog[0], id: 'empty-map-lift', muscleMap: { primary: [], secondary: [] } };
        return { ...actual, EXERCISE_LIBRARY: { ...lib, catalog: [...lib.catalog, blank] } };
      });
      ({ weeklySetsByMuscle: weekly } = jest.requireActual<typeof import('../../src/shared/gym/muscles')>('../../src/shared/gym/muscles'));
    });
    jest.dontMock('../../src/shared/gym/library');
    const r = weekly([session(MON, [set('empty-map-lift')])], MON, SUN);
    expect(r.other).toBe(1);
    expect(r.coreOnly).toBe(0);
    expect(r.groups.every((g) => g.sets === 0)).toBe(true);
  });

  it('warm-ups and sets not done are out', () => {
    const r = week([session(MON, [set('leg-press', { warmup: true }), set('leg-press', { done: false }), set('leg-press')])]);
    expect(setsOf(r).quads).toBe(1);
  });

  it('fractional: primary 1, secondary ½, with each exercise’s share', () => {
    const r = week([session(MON, [set('chest-press'), set('chest-press'), set('shoulder-press'), set('shoulder-press'), set('shoulder-press')])]);
    const chest = r.groups.find((g) => g.group === 'chest')!;
    expect(chest.sets).toBe(3.5);
    expect(chest.exercises).toEqual([
      { id: 'chest-press', sets: 2 },
      { id: 'shoulder-press', sets: 1.5 },
    ]);
    expect(setsOf(r).triceps).toBe(2.5);
    expect(setsOf(r).front_shoulders).toBe(4);
  });

  it('a swap counts under the swap’s own map', () => {
    const r = week([session(MON, [set('lat-pulldown', { swapId: 'db-pullover' }), set('seated-leg-curl', { swapId: 'db-rdl' })])]);
    expect(setsOf(r)).toMatchObject({ back: 1, chest: 0.5, biceps: 0, hamstrings: 1, glutes: 1 });
    expect(r.groups.find((g) => g.group === 'back')!.exercises).toEqual([{ id: 'db-pullover', sets: 1 }]);
  });

  it('unknown ids go to other, done working sets only', () => {
    const r = week([session(MON, [set('my-custom-curl'), set('my-custom-curl'), set('my-custom-curl', { warmup: true }), set('lat-pulldown', { swapId: 'retired-swap' })])]);
    expect(r.other).toBe(3);
    expect(r.groups.every((g) => g.sets === 0)).toBe(true);
  });

  it('deleted sessions and sessions outside the range (inclusive) are skipped; a running one counts', () => {
    const r = week([
      session('2026-11-29', [set('leg-press')]),
      session(MON, [set('leg-press')]),
      session(SUN, [set('leg-press')]),
      session('2026-12-07', [set('leg-press')]),
      session('2026-12-02', [set('leg-press')], '2026-12-02T18:00:00.000Z'),
      // A session still running: its done sets count, the rest don't
      session('2026-12-03', [set('leg-press'), set('leg-press', { done: false })]),
    ]);
    expect(setsOf(r).quads).toBe(3);
  });

  it('the plan’s week (weeks 2+: 2 sets × 3 sessions, warm-ups logged): Back 12, Chest 9 … Glutes 3', () => {
    const day = (localDate: string) =>
      session(
        localDate,
        EXERCISE_LIBRARY.exercises.map((e) => e.id).flatMap((id) => [set(id, { warmup: true }), set(id), set(id)]),
      );
    const r = week([day('2026-11-30'), day('2026-12-02'), day('2026-12-04')]);
    expect(setsOf(r)).toEqual({
      back: 12,
      chest: 9,
      front_shoulders: 9,
      rear_shoulders: 6,
      biceps: 6,
      triceps: 6,
      quads: 6,
      glutes: 3,
      hamstrings: 6,
      inner_thighs: 3,
      // The four groups added with the lift catalogue: the plan's lifts don't train them
      lower_back: 0,
      side_shoulders: 0,
      forearms: 0,
      calves: 0,
    });
    expect(r.coreOnly).toBe(0);
    expect(r.groups.find((g) => g.group === 'back')!.exercises).toEqual([
      { id: 'lat-pulldown', sets: 6 },
      { id: 'seated-row', sets: 6 },
    ]);
    expect(r.other).toBe(0);
  });
});
