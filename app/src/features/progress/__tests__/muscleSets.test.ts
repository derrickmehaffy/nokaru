/**
 * The local stand-in for the shared P5 helper (design §1): these fixtures move with it to
 * @nokaru/shared when Build: Server's PR lands. Done working sets only; primary 1, secondary ½;
 * a swap counts as itself; unknown ids are Other; the plan's week matches Research (#431 §2).
 */
import type { WorkoutSet } from '@nokaru/shared';

import { MUSCLE_GROUPS, muscleMapFor, weeklySetsByMuscle } from '../muscleSets';

const set = (exerciseId: string, over: Partial<WorkoutSet> = {}): WorkoutSet => ({ exerciseId, swapId: null, setIndex: 0, warmup: false, weight: 50, unit: 'kg', reps: 10, done: true, doneAt: null, hr: null, ...over });
const session = (localDate: string, sets: WorkoutSet[], deletedAt: string | null = null) => ({ localDate, deletedAt, sets });
const sets = (w: ReturnType<typeof weeklySetsByMuscle>) => Object.fromEntries(w.groups.map((g) => [g.group, g.sets]));

it("the plan's week (2 sets × 6 exercises × 3 sessions) matches Research's table", () => {
  const day = ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press'].flatMap((id) => [set(id), set(id, { setIndex: 1 })]);
  const w = weeklySetsByMuscle([session('2026-11-30', day), session('2026-12-02', day), session('2026-12-04', day)], '2026-11-30', '2026-12-06');
  expect(sets(w)).toEqual({ back: 12, chest: 9, front_shoulders: 9, rear_shoulders: 6, biceps: 6, triceps: 6, quads: 6, glutes: 3, hamstrings: 6, inner_thighs: 3 });
  expect(w.other).toBe(0);
});

it('warm-ups, not-done sets, deleted and out-of-week sessions never count', () => {
  const w = weeklySetsByMuscle(
    [session('2026-11-30', [set('chest-press', { warmup: true }), set('chest-press', { done: false }), set('chest-press')]), session('2026-12-01', [set('chest-press')], '2026-12-01T10:00:00Z'), session('2026-12-07', [set('chest-press')])],
    '2026-11-30',
    '2026-12-06',
  );
  expect(sets(w).chest).toBe(1);
});

it("a swap counts under its own map; unknown ids are Other; core is never a group", () => {
  const w = weeklySetsByMuscle([session('2026-11-30', [set('chest-press', { swapId: 'db-rdl' }), set('mystery-move')])], '2026-11-30', '2026-12-06');
  expect(sets(w)).toMatchObject({ chest: 0, hamstrings: 1, glutes: 1 });
  expect(w.other).toBe(1);
  expect(w.groups.map((g) => g.group)).toEqual(MUSCLE_GROUPS.filter((g) => g !== 'core'));
  expect(w.groups.find((g) => g.group === 'glutes')?.exercises).toEqual([{ id: 'db-rdl', sets: 1 }]);
});

it('every library exercise and swap has a map; cardio and finishers do not', () => {
  for (const id of ['leg-press', 'goblet-squat', 'box-squat-bw', 'chest-press', 'db-bench', 'incline-pushup', 'seated-row', 'db-row', 'cable-row', 'band-row', 'lat-pulldown', 'assisted-pullup', 'cable-pulldown-1arm', 'db-pullover', 'band-pulldown', 'seated-leg-curl', 'lying-leg-curl', 'db-rdl', 'glute-bridge', 'shoulder-press', 'db-shoulder-press', 'high-incline-db-press', 'standing-db-press', 'band-overhead-press']) {
    expect([id, muscleMapFor(id) !== null]).toEqual([id, true]);
  }
  for (const id of ['warmup-bike', 'finisher-easy', 'incline-walk', 'plank']) expect(muscleMapFor(id)).toBeNull();
});
