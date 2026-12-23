/**
 * #1003 part 3 (plan-week-values.md §2a): at a block change (a lower top than the range the last full
 * session was done under), the hint adds a step only if that session reached the top of its old range.
 * Behind app-config planWeekReps. Synthetic data.
 */
import { createMemoryDb } from '@/data/db.memory';
import type { LastWeight } from '../data';
import { lastWeights, saveSession } from '../data';
import { draftPlanOf, planHintOpts } from '../planDraft';
import { startWeight } from '../progress';
import type { WorkoutSet } from '../schema';
import type { RunnablePlan } from '../trainingPlans';

const T0 = Date.parse('2026-12-17T15:00:00.000Z');
const PLAN: RunnablePlan = {
  clientId: 'p1',
  documentId: 'plandoc1',
  name: 'Example plan',
  revision: 1,
  weeks: 8,
  days: [
    {
      key: 'a',
      name: 'Day A',
      warmupMin: 0,
      finisherMin: 0,
      lifts: [
        {
          key: 'a-legs',
          exerciseId: 'leg-press',
          sets: 2,
          optionalSets: 0,
          repMin: 8,
          repMax: 12,
          restSec: 90,
          warmup: false,
          progression: 'double',
          repsByWeek: [
            { fromWeek: 1, repMin: 8, repMax: 12 },
            { fromWeek: 5, repMin: 4, repMax: 6 },
          ],
        },
      ],
    },
  ],
  lighterWeeks: [],
  weekSets: [],
  weekdays: null,
  lighterLoadPct: null,
  updatedAt: new Date(T0).toISOString(),
};
const day = (week: number, lastWeek: number | null, weekReps = true) =>
  draftPlanOf(PLAN, { day: PLAN.days[0], week, beyondPlan: false }, { weekReps, lastWeekOf: () => lastWeek });
const set = (setIndex: number, reps: number): WorkoutSet => ({ exerciseId: 'leg-press', setIndex, warmup: false, weight: 100, unit: 'lb', reps, done: true });
const last = (reps: number): LastWeight => ({ weight: 100, unit: 'lb', reps: [reps, reps], sequenceNo: 4, previousTop: null, sets: [set(1, reps), set(2, reps)], planWeekNo: 4 });

describe('previousRange at Start', () => {
  it('week 5 after a week-4 session: the old 8–12 range is carried', () => {
    expect(day(5, 4).lifts[0]!.previousRange).toEqual({ min: 8, max: 12 });
  });

  it('none: the same block, a range that rises, no plan week last time, or no flag', () => {
    expect(day(4, 3).lifts[0]!.previousRange).toBeUndefined();
    expect(day(5, 6).lifts[0]!.previousRange).toBeUndefined();
    expect(day(5, null).lifts[0]!.previousRange).toBeUndefined();
    expect(day(5, 4, false).lifts[0]!.previousRange).toBeUndefined();
  });
});

describe('the hint at a block change', () => {
  it('reached the old top (12): one step up; short of it (10): the weight holds', () => {
    const opts = planHintOpts({ plan: day(5, 4) }, 'leg-press');
    expect(startWeight(last(12), 'leg-press', false, opts)).toEqual({ weight: 105, unit: 'lb' });
    expect(startWeight(last(10), 'leg-press', false, opts)).toEqual({ weight: 100, unit: 'lb' });
    // Without the block change, 10 reps against 4–6 would read as an add
    const plain = planHintOpts({ plan: day(5, null) }, 'leg-press');
    expect(startWeight(last(10), 'leg-press', false, plain)).toEqual({ weight: 105, unit: 'lb' });
  });
});

it('last time carries its session\'s plan week (null for one without)', () => {
  const db = createMemoryDb();
  const base = { localDate: '2026-12-10', startedAt: '2026-12-10T18:00:00.000Z', endedAt: '2026-12-10T18:50:00.000Z', cardio: [] };
  saveSession(db, { ...base, clientId: 'c0000000-0000-4000-8000-000000000001', sequenceNo: 1, sets: [set(1, 10)] });
  expect(lastWeights(db)['leg-press']?.planWeekNo).toBeNull();
  saveSession(db, { ...base, clientId: 'c0000000-0000-4000-8000-000000000002', sequenceNo: 2, sets: [set(1, 10)], planId: 'plandoc1', planDay: 'a', planRevision: 1, planWeekNo: 4 } as never);
  expect(lastWeights(db)['leg-press']?.planWeekNo).toBe(4);
});
