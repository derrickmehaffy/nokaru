/**
 * QA 2 on 1.9.1 (#810's smoke): a barbell bench swapped in with no history started blank, and +5
 * gave "5 lb with the bar", below the empty bar. A barbell lift's total starts at the empty bar
 * (45 lb / 20 kg, the slot's unit) and its stepper never goes below it. The rack's "Not sure" about
 * safeties is stored as unset (not No), and still asks the rack question.
 */
import { PRESETS, SLOTS } from '@nokaru/shared';

import { setAttr, toggleFamily } from '@/features/gyms/equipment';
import { addLift, createDraft, prefill, setWeight, toSessionInput, type DraftSet, type GymDraft } from '../draft';
import type { LastWeight } from '../data';
import type { SlotId } from '../library';
import { safetiesGated } from '../liftPicker';
import { stepWeight, MAX_WEIGHT } from '../plan';
import { catalogueSwapsFor, swapToCatalogue } from '../swap';
import { suggestedWarmupWeight, warmupPlan } from '../warmup';
import { syncWarmups } from '../warmupSync';
import { EMPTY_BAR, emptyBarWeight } from '../weightBasis';

const UUID = '00000000-0000-4000-8000-000000000001';
const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const gymRow = (equipment: object) =>
  ({ clientId: 'g1', documentId: null, name: 'Downtown', equipment }) as unknown as Parameters<typeof createDraft>[0]['gym'];
const barbellGym = (rack: object) => ({ ...PRESETS['big-box'], barbell: {}, rack });
const draft = (equipment: object): GymDraft =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-11-29', now: T, gym: gymRow(equipment), lastUsed: NO_LAST_USED, last: {} });
const lastAt = (weight: number, unit: 'lb' | 'kg'): LastWeight => ({ weight, unit, reps: [10, 10], sequenceNo: 3, sets: [], previousTop: null });

describe('the empty bar', () => {
  it('is 45 lb / 20 kg for a lift that needs a barbell; nothing for other lifts or EZ / Smith bars', () => {
    expect(EMPTY_BAR).toEqual({ lb: 45, kg: 20 });
    expect(emptyBarWeight('barbell-bench-press', 'lb')).toBe(45);
    expect(emptyBarWeight('barbell-bench-press', 'kg')).toBe(20);
    expect(emptyBarWeight('barbell-back-squat', 'lb')).toBe(45);
    for (const id of ['chest-press', 'db-bench', 'leg-press', 'pushup']) expect(emptyBarWeight(id, 'lb')).toBe(0);
    expect(emptyBarWeight(null, 'lb')).toBe(0);
    expect(emptyBarWeight(undefined, 'kg')).toBe(0);
  });

  it('a barbell lift with no history pre-fills the empty bar in the given unit; history wins; others stay blank', () => {
    expect(prefill({}, 'barbell-bench-press', false, 'lb')).toEqual({ weightText: '45', unit: 'lb' });
    expect(prefill({}, 'barbell-bench-press', false, 'kg')).toEqual({ weightText: '20', unit: 'kg' });
    expect(prefill({}, 'barbell-bench-press')).toEqual({ weightText: '45', unit: 'lb' });
    expect(prefill({ 'barbell-bench-press': lastAt(65, 'lb') }, 'barbell-bench-press', true, 'kg').weightText).toBe('65');
    expect(prefill({}, 'chest-press', false, 'lb')).toEqual({ weightText: '', unit: null });
  });

  it('swapping chest press for the barbell bench with no history starts at the bar, in the slot unit', () => {
    const d = draft(barbellGym({ safeties: true }));
    expect(swapToCatalogue(d, 'chest-press', 'barbell-bench-press', false).exercises['chest-press']).toMatchObject({ weightText: '45', unit: 'lb' });
    const kg: GymDraft = { ...d, exercises: { ...d.exercises, 'chest-press': { ...d.exercises['chest-press'], unit: 'kg' } } };
    expect(swapToCatalogue(kg, 'chest-press', 'barbell-bench-press', false).exercises['chest-press']).toMatchObject({ weightText: '20', unit: 'kg' });
  });

  it('the stepper floors at the bar: from blank +5 is 45, never 5; down from the bar stays at the bar', () => {
    expect(stepWeight(0, 1, 'lb', MAX_WEIGHT, 45)).toBe(45);
    expect(stepWeight(45, -1, 'lb', MAX_WEIGHT, 45)).toBe(45);
    expect(stepWeight(45, 1, 'lb', MAX_WEIGHT, 45)).toBe(50);
    expect(stepWeight(50, -1, 'lb', MAX_WEIGHT, 45)).toBe(45);
    expect(stepWeight(0, 1, 'kg', MAX_WEIGHT, 20)).toBe(20);
    expect(stepWeight(20, -1, 'kg', MAX_WEIGHT, 20)).toBe(20);
    // No floor (not a barbell lift): as before
    expect(stepWeight(0, 1, 'lb', MAX_WEIGHT)).toBe(5);
    expect(stepWeight(5, -1, 'lb', MAX_WEIGHT)).toBe(0);
  });
});

// QA 2 on #827: warm-ups were still suggested below the bar (20 × 8 → 30 × 4 at 45 working)
describe('barbell warm-ups', () => {
  // The PM on #827: at or below the bar, one empty-bar warm-up; none when it would equal the working weight
  it('are never suggested below the empty bar, collapse into one at the bar, and none at the bar itself', () => {
    expect(warmupPlan(45, 'lb', null, 45)).toEqual([]);
    expect(warmupPlan(40, 'lb', null, 45)).toEqual([]);
    expect(warmupPlan(50, 'lb', null, 45)).toEqual([{ step: 1, weight: 45, reps: 8 }]);
    expect(warmupPlan(65, 'lb', null, 45)).toEqual([{ step: 1, weight: 45, reps: 8 }]);
    expect(warmupPlan(20, 'kg', null, 20)).toEqual([]);
    expect(warmupPlan(30, 'kg', null, 20)).toEqual([{ step: 1, weight: 20, reps: 8 }]);
    // Never two warm-ups at the bar: the second only once it clears the first by the ramp
    for (let w = 50; w <= 300; w += 5) {
      const plan = warmupPlan(w, 'lb', null, 45).map((p) => p.weight);
      expect(plan.every((p) => p >= 45 && p < w)).toBe(true);
      expect(new Set(plan).size).toBe(plan.length);
    }
    // No weight yet: one warm-up with no weight, as before
    expect(warmupPlan(0, 'lb', null, 45)).toEqual([{ step: 1, weight: 0, reps: 8 }]);
    // Heavy enough: as before
    expect(warmupPlan(135, 'lb', null, 45)).toEqual(warmupPlan(135, 'lb', null));
    expect(warmupPlan(135, 'lb', null, 45).map((w) => w.weight)).toEqual([65, 100]);
    // No floor (not a barbell lift): as before
    expect(warmupPlan(45, 'lb', null).map((w) => w.weight)).toEqual([20, 30]);
    expect(suggestedWarmupWeight(1, 45, 'lb', null, 45)).toBe(45);
    expect(suggestedWarmupWeight(2, 50, 'lb', null, 45)).toBe(45);
    expect(suggestedWarmupWeight(2, 50, 'lb', null)).toBe(35);
    // The floor never lifts a warm-up above the working weight, and no weight yet stays none
    expect(suggestedWarmupWeight(1, 30, 'lb', null, 45)).toBe(30);
    expect(suggestedWarmupWeight(1, 0, 'lb', null, 45)).toBe(0);
  });

  const warm: DraftSet = { setIndex: 0, warmup: true, reps: 8, done: false };
  const warm2: DraftSet = { setIndex: 0, warmup: true, step: 2, reps: 4, done: false };

  it('a warm-up row shows and saves the bar, for a swapped-in barbell lift and an added one; others as before', () => {
    const slot = { sets: [warm, warm2], weightText: '50', unit: 'lb' as const };
    expect([setWeight({ ...slot, exercise: 'barbell-bench-press' }, 0), setWeight({ ...slot, exercise: 'barbell-bench-press' }, 1)]).toEqual([45, 45]);
    expect([setWeight({ ...slot, exercise: 'chest-press' }, 0), setWeight({ ...slot, exercise: 'chest-press' }, 1)]).toEqual([25, 35]);
    expect(setWeight({ ...slot, id: 'barbell-deadlift' }, 0)).toBe(45);
    // A warm-up's own weight (adjusted, or lifted) is kept as it is
    expect(setWeight({ ...slot, exercise: 'barbell-bench-press', sets: [{ ...warm, weight: 25 }] }, 0)).toBe(25);

    const d = swapToCatalogue(draft(barbellGym({ safeties: true })), 'chest-press', 'barbell-bench-press', false);
    const x = d.exercises['chest-press'];
    const withWarm: GymDraft = { ...d, exercises: { ...d.exercises, 'chest-press': { ...x, weightText: '50', sets: [warm, ...x.sets] } } };
    const saved = toSessionInput(withWarm, T).sets.filter((s) => s.exerciseId === 'chest-press' && s.warmup);
    expect(saved.map((s) => [s.weight, s.swapId])).toEqual([[45, 'barbell-bench-press']]);
  });
});

describe('barbell warm-up rows', () => {
  const atWeight = (id: string, weightText: string) => {
    const d = addLift(draft(barbellGym({ safeties: true })), id);
    return syncWarmups({ ...d, added: d.added!.map((a) => ({ ...a, weightText })) }, { mode: 'auto' }).added![0];
  };
  const warmups = (a: ReturnType<typeof atWeight>) => a.sets.flatMap((s, i) => (s.warmup ? [setWeight(a, i)] : []));

  it('every barbell lift: 65 lb gets one warm-up at the bar (not 30 → 45), 45 lb none, 135 the usual ramp', () => {
    for (const id of ['barbell-deadlift', 'barbell-back-squat', 'barbell-row', 'barbell-overhead-press']) {
      expect(warmups(atWeight(id, '65'))).toEqual([45]);
      expect(warmups(atWeight(id, '45'))).toEqual([]);
      expect(warmups(atWeight(id, '135'))).toEqual([65, 100]);
    }
  });
});

describe('rack safeties: Not sure', () => {
  it('is stored unset, from a new rack, Yes or No', () => {
    expect(toggleFamily({}, 'rack', true, null).rack).toEqual({});
    expect(setAttr({ rack: { safeties: true } }, 'rack', 'notSure', null).rack).toEqual({});
    expect(setAttr({ rack: { safeties: false } }, 'rack', 'notSure', null).rack).toEqual({});
  });

  it('still asks the rack question before the barbell bench or back squat, as No does; only Yes skips it', () => {
    for (const id of ['barbell-bench-press', 'barbell-back-squat']) {
      expect(safetiesGated(barbellGym({}), id)).toBe(true);
      expect(safetiesGated(barbellGym({ safeties: false }), id)).toBe(true);
      expect(safetiesGated(barbellGym({ safeties: true }), id)).toBe(false);
    }
    // The swap still offers the barbell bench at a gym whose rack is Not sure (the sheet asks first)
    expect(catalogueSwapsFor(draft(barbellGym({})), 'chest-press').map((l) => l.id)).toContain('barbell-bench-press');
  });
});

describe('the plan tree’s bar lifts (#902)', () => {
  it('a landmine press has no empty-bar floor (plates loaded only); a trap bar varies by gym, so none either', () => {
    expect(emptyBarWeight('landmine-press', 'lb')).toBe(0);
    expect(emptyBarWeight('trap-bar-deadlift', 'kg')).toBe(0);
    expect(emptyBarWeight('barbell-bench-press', 'lb')).toBe(EMPTY_BAR.lb);
  });
});
