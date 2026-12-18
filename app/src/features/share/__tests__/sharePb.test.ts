/**
 * The personal-best card's set (#573; PM 2026-12-18): the session's best set by the personal-best
 * rule, with the stored figure first (what was on the bar) and Show both as usual (preferences.md §3).
 * Synthetic figures only (#497): an odd made-up weight on a goblet squat.
 */
import type { WorkoutSet } from '@/features/gym/schema';
import { bestSetOf, pbSetText } from '../SharePb';

const set = (o: Partial<WorkoutSet>): WorkoutSet =>
  ({ exerciseId: 'goblet-squat', swapId: null, setIndex: 0, warmup: false, weight: 37, unit: 'lb', reps: 11, done: true, doneAt: null, hr: null, ...o }) as WorkoutSet;

describe('bestSetOf', () => {
  it('the most weight × reps among done working sets of that exercise, compared in kg', () => {
    const sets = [set({ weight: 37, reps: 11 }), set({ weight: 43, reps: 7, setIndex: 1 }), set({ weight: 23, unit: 'kg', reps: 11, setIndex: 2 })];
    // 37 lb × 11 ≈ 185 kg·reps; 43 lb × 7 ≈ 137; 23 kg × 11 = 253: the kg set wins
    expect(bestSetOf(sets, 'goblet-squat')).toBe(sets[2]);
  });

  it('skips warm-ups, sets not done, sets without reps, and other exercises; a swap counts as its own', () => {
    const sets = [
      set({ warmup: true, weight: 91 }),
      set({ done: false, weight: 91, setIndex: 1 }),
      set({ reps: null, weight: 91, setIndex: 2 }),
      set({ exerciseId: 'chest-press', weight: 91, setIndex: 3 }),
      set({ exerciseId: 'chest-press', swapId: 'goblet-squat', weight: 53, setIndex: 4 }),
      set({ weight: 41, setIndex: 5 }),
    ];
    expect(bestSetOf(sets, 'goblet-squat')!.weight).toBe(53);
    expect(bestSetOf([set({ warmup: true })], 'goblet-squat')).toBeNull();
  });
});

describe('pbSetText', () => {
  it('the stored figure first, the other system when it differs or Show both is on; never a body weight', () => {
    expect(pbSetText(set({}), { units: 'imperial', showBoth: false })).toBe('37 lb × 11 reps');
    expect(pbSetText(set({}), { units: 'imperial', showBoth: true })).toBe('37 lb (16.8 kg) × 11 reps');
    expect(pbSetText(set({}), { units: 'metric', showBoth: false })).toBe('37 lb (16.8 kg) × 11 reps');
    expect(pbSetText(set({ weight: 23, unit: 'kg' }), { units: 'metric', showBoth: false })).toBe('23 kg × 11 reps');
  });
});
