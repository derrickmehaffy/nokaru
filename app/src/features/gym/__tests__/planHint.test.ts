/**
 * The progression hint on a custom plan lift (training-plans.md §6): the plan lift's rep range moves
 * every number in the rule and in the copy, `reps` never suggests more weight, `none` gives no hint,
 * and a swap keeps the plan lift's range. With no plan, today's 8–12 words exactly. Also the swap
 * sheet's "busy" pick on a plan lift that isn't a built-in slot (it threw on #855's head).
 */
import { PRESETS } from '@nokaru/shared';

import type { GymRow } from '@/features/gyms/schema';
import type { LastWeight } from '../data';
import { createPlanDraft } from '../draft';
import type { SlotId } from '../library';
import { draftPlanOf } from '../planDraft';
import { hintFor, hintLine, nextTimeText, startWeight, todayHint } from '../progress';
import { pickBusy } from '../swap';
import type { RunnablePlan } from '../trainingPlans';

const RANGE = { min: 6, max: 10 };
const last = (reps: number[], weight = 100, previousTop: LastWeight['previousTop'] = null): LastWeight =>
  ({
    weight,
    unit: 'lb',
    reps,
    sequenceNo: 3,
    previousTop,
    sets: reps.map((r, i) => ({ exerciseId: 'leg-press', setIndex: i + 1, warmup: false, weight, unit: 'lb', reps: r, done: true })),
  }) as unknown as LastWeight;

describe('the rep range moves the rule and the words', () => {
  it('10 on every set is an increase on a 6–10 lift, and a hold aiming for 12 on the built-in plan', () => {
    expect(hintFor(last([10, 10]), 'leg-press', { repRange: RANGE }).type).toBe('addWeight');
    const builtIn = hintFor(last([10, 10]), 'leg-press');
    expect(builtIn.type).toBe('hold');
    expect(nextTimeText(builtIn, 'leg-press')).toBe('Next time: same weight, aim for 12 on every set');
  });

  it('a hold aims for the range’s top, in the words too', () => {
    const h = hintFor(last([8, 7]), 'leg-press', { repRange: RANGE });
    expect(h).toMatchObject({ type: 'hold', targetReps: 10 });
    expect(nextTimeText(h, 'leg-press')).toBe('Next time: same weight, aim for 10 on every set');
    expect(hintLine({ last: last([8, 7]), variantId: 'leg-press', plan: { repRange: RANGE } })).toBe('Next time: same weight, aim for 10 on every set');
  });

  it('a back-off is under the range’s bottom, said with it', () => {
    const l = last([5, 5], 110, { weight: 100, unit: 'lb' });
    expect(hintFor(l, 'leg-press', { repRange: RANGE }).type).toBe('backOff');
    expect(todayHint({ last: l, variantId: 'leg-press', suggested: true, plan: { repRange: RANGE } })).toBe('Down to 100 lb: under 6 reps after the last increase');
    // 5 reps is a back-off on the built-in plan too, said with its 8
    expect(todayHint({ last: l, variantId: 'leg-press', suggested: true })).toBe('Down to 100 lb: under 8 reps after the last increase');
  });

  it('the increase Start pre-fills says the range’s top', () => {
    expect(todayHint({ last: last([10, 10]), variantId: 'leg-press', suggested: true, plan: { repRange: RANGE } })).toBe('Up 5 lb from last time: 10 on every set');
  });
});

describe('progression', () => {
  it('reps: never more weight; the same weight, aiming for the top', () => {
    const h = hintFor(last([10, 10]), 'leg-press', { repRange: RANGE, progression: 'reps' });
    expect(h).toMatchObject({ type: 'hold', nextWeight: 100, targetReps: 10 });
    expect(startWeight(last([10, 10]), 'leg-press', false, { repRange: RANGE, progression: 'reps' })).toEqual({ weight: 100, unit: 'lb' });
  });

  it('none: no hint at all, and Start keeps last time’s weight', () => {
    const opts = { repRange: RANGE, progression: 'none' as const };
    expect(hintLine({ last: last([10, 10]), variantId: 'leg-press', plan: opts })).toBeNull();
    expect(todayHint({ last: last([10, 10]), variantId: 'leg-press', suggested: true, plan: opts })).toBeNull();
    expect(startWeight(last([10, 10]), 'leg-press', false, opts)).toEqual({ weight: 100, unit: 'lb' });
  });
});

describe('on a plan day', () => {
  const lift = (key: string, exerciseId: string, extra: Record<string, unknown> = {}) => ({ key, exerciseId, sets: 2, optionalSets: 0, repMin: 6, repMax: 10, restSec: 90, warmup: false, progression: 'double' as const, ...extra });
  const PLAN: RunnablePlan = {
    clientId: 'p1',
    documentId: 'plandoc1',
    name: 'Example plan',
    revision: 1,
    weeks: 4,
    days: [{ key: 'a', name: 'Day A', warmupMin: 0, finisherMin: 0, lifts: [lift('a-legs', 'leg-press'), lift('a-bench', 'db-bench')] }],
    lighterWeeks: [],
    weekSets: [],
    weekdays: null,
    lighterLoadPct: null,
    updatedAt: '2026-12-17T15:00:00.000Z',
  };
  const make = (lasts: Record<string, LastWeight>) =>
    createPlanDraft({
      clientId: 's1',
      sequenceNo: 3,
      localDate: '2026-12-17',
      now: 0,
      gym: { clientId: 'g', equipment: PRESETS['big-box'] } as unknown as GymRow,
      plan: draftPlanOf(PLAN, { day: PLAN.days[0], week: 1, beyondPlan: false }),
      last: lasts,
    });

  it('Start pre-fills the increase the plan lift’s range calls for', () => {
    expect(make({ 'leg-press': last([10, 10]) }).exercises['leg-press' as SlotId].weightText).toBe('105');
  });

  it('the swap sheet’s busy pick on a plan lift that isn’t a built-in slot swaps it (it threw before)', () => {
    const d = make({});
    expect(() => pickBusy(d, 'db-bench' as SlotId, 'incline-pushup')).not.toThrow();
    // leg-press is another lift of the day, never a candidate: nothing changes
    expect(pickBusy(d, 'db-bench' as SlotId, 'leg-press').exercises['db-bench' as SlotId].exercise).toBe('db-bench');
    expect(pickBusy(d, 'db-bench' as SlotId, 'incline-pushup').exercises['db-bench' as SlotId].exercise).toBe('incline-pushup');
  });
});
