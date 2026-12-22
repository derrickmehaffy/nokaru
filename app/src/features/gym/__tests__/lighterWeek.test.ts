/**
 * #1003 part 2 (plan-week-values.md §2, §2a): a scheduled lighter week drops the weight of an
 * external-load lift on double progression, with its "Lighter week" hint, and its sets below the
 * working weight save as eased. Behind app-config planWeekReps. Synthetic data.
 */
import Storage from 'expo-sqlite/kv-store';
import { PRESETS } from '@nokaru/shared';

import type { GymRow } from '@/features/gyms/schema';
import type { LastWeight } from '../data';
import { createPlanDraft, DRAFT_KEY, loadDraft, saveDraft, toggleSetDone, toSessionInput, type GymDraft } from '../draft';
import type { SlotId } from '../library';
import { draftPlanOf, planHintOpts } from '../planDraft';
import { hintLine, lighterFor, startWeight } from '../progress';
import type { RunnablePlan } from '../trainingPlans';

const T0 = Date.parse('2026-12-17T15:00:00.000Z');
const lift = (key: string, exerciseId: string, extra: Record<string, unknown> = {}) => ({
  key,
  exerciseId,
  sets: 2,
  optionalSets: 0,
  repMin: 8,
  repMax: 12,
  restSec: 90,
  warmup: false,
  progression: 'double' as const,
  ...extra,
});
const PLAN: RunnablePlan = {
  clientId: 'p1',
  documentId: 'plandoc1',
  name: 'Example plan',
  revision: 1,
  weeks: 4,
  days: [{ key: 'a', name: 'Day A', warmupMin: 0, finisherMin: 0, lifts: [lift('a-legs', 'leg-press'), lift('a-pull', 'assisted-pullup'), lift('a-reps', 'chest-press', { progression: 'reps' })] }],
  lighterWeeks: [4],
  weekSets: [],
  weekdays: null,
  lighterLoadPct: 90,
  updatedAt: new Date(T0).toISOString(),
};
const day = (week: number, weekReps = true) => draftPlanOf(PLAN, { day: PLAN.days[0], week, beyondPlan: false }, { weekReps });
/** Last time: 2 working sets at `weight` lb × 10 (inside 8–12: the plain hint holds the weight). */
const last = (weight: number): LastWeight => ({
  weight,
  unit: 'lb',
  reps: [10, 10],
  sequenceNo: 1,
  previousTop: null,
  sets: [1, 2].map((setIndex) => ({ exerciseId: 'leg-press', setIndex, warmup: false, weight, unit: 'lb' as const, reps: 10, done: true })),
});

describe('which lifts drop (§2)', () => {
  it('a scheduled lighter week with planWeekReps: only the external-load, double-progression lift', () => {
    const lifts = day(4).lifts;
    expect(lifts.find((l) => l.exerciseId === 'leg-press')?.lighterPct).toBe(90);
    expect(lifts.find((l) => l.exerciseId === 'assisted-pullup')?.lighterPct).toBeUndefined();
    expect(lifts.find((l) => l.exerciseId === 'chest-press')?.lighterPct).toBeUndefined();
  });

  it('never on another week, nor without the flag, nor with no load on the plan or the lift', () => {
    expect(day(3).lifts[0]!.lighterPct).toBeUndefined();
    expect(day(4, false).lifts[0]!.lighterPct).toBeUndefined();
    const none = draftPlanOf({ ...PLAN, lighterLoadPct: null }, { day: PLAN.days[0], week: 4, beyondPlan: false }, { weekReps: true });
    expect(none.lifts[0]!.lighterPct).toBeUndefined();
    // A lift's own load overrides the plan's
    const own = { ...PLAN, days: [{ ...PLAN.days[0], lifts: [lift('a-legs', 'leg-press', { lighterLoadPct: 80 })] }] };
    expect(draftPlanOf(own, { day: own.days[0], week: 4, beyondPlan: false }, { weekReps: true }).lifts[0]!.lighterPct).toBe(80);
  });
});

describe('the weight and the hint', () => {
  it('drops from the working weight in whole steps: 100 lb at 90 % is 90 lb, said "Lighter week: 12 at 90 lb"', () => {
    const opts = planHintOpts({ plan: day(4) }, 'leg-press');
    expect(lighterFor(last(100), 'leg-press', opts)).toEqual({ weight: 90, unit: 'lb', W: 100 });
    expect(startWeight(last(100), 'leg-press', false, opts)).toEqual({ weight: 90, unit: 'lb' });
    expect(hintLine({ last: last(100), variantId: 'leg-press', plan: opts })).toBe('Lighter week: 12 at 90 lb');
  });

  it('the floor (one step or less) keeps the weight; a normal week is unchanged', () => {
    const opts = planHintOpts({ plan: day(4) }, 'leg-press');
    expect(lighterFor(last(5), 'leg-press', opts)).toBeNull();
    expect(startWeight(last(5), 'leg-press', false, opts)).toEqual({ weight: 5, unit: 'lb' });
    const normal = planHintOpts({ plan: day(3) }, 'leg-press');
    expect(startWeight(last(100), 'leg-press', false, normal)).toEqual({ weight: 100, unit: 'lb' });
  });
});

describe('eased sets (§2a)', () => {
  const gym = { clientId: 'g1', equipment: PRESETS['big-box'] } as unknown as GymRow;
  const start = (week: number): GymDraft =>
    createPlanDraft({ clientId: 's1', sequenceNo: 7, localDate: '2026-12-17', now: T0, gym, plan: day(week), last: { 'leg-press': last(100) } });
  const tickAll = (d: GymDraft, weightText?: string): GymDraft => {
    const x = d.exercises['leg-press' as SlotId];
    let sets = x.sets;
    sets.forEach((s, i) => {
      if (!s.warmup) sets = toggleSetDone(sets, i, T0);
    });
    return { ...d, exercises: { ...d.exercises, ['leg-press']: { ...x, sets, ...(weightText ? { weightText } : {}) } } };
  };
  const saved = (d: GymDraft) => toSessionInput(d, T0).sets.filter((s) => s.exerciseId === 'leg-press' && !s.warmup && s.done);

  it('the lighter week starts at 90 lb and its sets save eased; typed back up to 100 they count', () => {
    const d = start(4);
    expect(d.exercises['leg-press' as SlotId].weightText).toBe('90');
    // The rows aim for the week's top, as the hint says (QA 2 on #1155); a normal week starts at the bottom
    expect(d.exercises['leg-press' as SlotId].sets.filter((s) => !s.warmup).every((s) => s.reps === 12)).toBe(true);
    expect(start(3).exercises['leg-press' as SlotId].sets.filter((s) => !s.warmup).every((s) => s.reps === 8)).toBe(true);
    expect(d.lighterW).toEqual({ 'leg-press': { weight: 100, unit: 'lb' } });
    expect(saved(tickAll(d)).every((s) => s.eased === true)).toBe(true);
    expect(saved(tickAll(d, '100')).some((s) => s.eased === true)).toBe(false);
  });

  it('a normal week saves nothing eased, and a stored draft keeps its working weights', () => {
    const normal = start(3);
    expect(normal.lighterW).toBeUndefined();
    expect(saved(tickAll(normal)).some((s) => s.eased === true)).toBe(false);
    saveDraft(start(4));
    expect(loadDraft()?.lighterW).toEqual({ 'leg-press': { weight: 100, unit: 'lb' } });
    Storage.removeItemSync(DRAFT_KEY);
  });
});
