/**
 * The personal-best card's set (#573; PM 2026-12-18): the session's best set by the personal-best
 * rule, with the stored figure first (what was on the bar) and Show both as usual (preferences.md §3).
 */
import type { WorkoutSet } from '@/features/gym/schema';
import { bestSetOf, pbSetText } from '../SharePb';

const set = (o: Partial<WorkoutSet>): WorkoutSet =>
  ({ exerciseId: 'leg-press', swapId: null, setIndex: 0, warmup: false, weight: 140, unit: 'lb', reps: 8, done: true, doneAt: null, hr: null, ...o }) as WorkoutSet;

describe('bestSetOf', () => {
  it('the most weight × reps among done working sets of that exercise, compared in kg', () => {
    const sets = [set({ weight: 140, reps: 8 }), set({ weight: 150, reps: 6, setIndex: 1 }), set({ weight: 70, unit: 'kg', reps: 8, setIndex: 2 })];
    // 140 lb × 8 = 1120 lb·reps (508 kg); 150 lb × 6 = 900; 70 kg × 8 = 560 kg: the kg set wins
    expect(bestSetOf(sets, 'leg-press')).toBe(sets[2]);
  });

  it('skips warm-ups, sets not done, sets without reps, and other exercises; a swap counts as its own', () => {
    const sets = [
      set({ warmup: true, weight: 300 }),
      set({ done: false, weight: 300, setIndex: 1 }),
      set({ reps: null, weight: 300, setIndex: 2 }),
      set({ exerciseId: 'chest-press', weight: 300, setIndex: 3 }),
      set({ exerciseId: 'chest-press', swapId: 'leg-press', weight: 160, setIndex: 4 }),
      set({ weight: 120, setIndex: 5 }),
    ];
    expect(bestSetOf(sets, 'leg-press')!.weight).toBe(160);
    expect(bestSetOf([set({ warmup: true })], 'leg-press')).toBeNull();
  });
});

describe('pbSetText', () => {
  it('the stored figure first, the other system when it differs or Show both is on; never a body weight', () => {
    expect(pbSetText(set({}), { units: 'imperial', showBoth: false })).toBe('140 lb × 8 reps');
    expect(pbSetText(set({}), { units: 'imperial', showBoth: true })).toBe('140 lb (63.5 kg) × 8 reps');
    expect(pbSetText(set({}), { units: 'metric', showBoth: false })).toBe('140 lb (63.5 kg) × 8 reps');
    expect(pbSetText(set({ weight: 60, unit: 'kg' }), { units: 'metric', showBoth: false })).toBe('60 kg × 8 reps');
  });
});
