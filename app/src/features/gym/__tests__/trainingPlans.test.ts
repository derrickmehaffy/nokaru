/**
 * Custom training plans on the phone (training-plans.md §2, §3, §5, §7): which plan the next Start
 * runs, where it is, and switching. The plans are fixtures with synthetic names; the content is a
 * shared template's, so it parses as the server would have stored it.
 */
import { PLAN_TEMPLATES } from '@nokaru/shared';

import { createMemoryDb } from '@/data/db.memory';
import type { Db } from '@/data/db';
import { outbox } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { nextSequenceNo } from '../data';
import { workoutSessions } from '../schema';
import { activePlan, activePlanRow, planPosition, planRowsAll, planSessionsDone, runnablePlan, setActivePlan } from '../trainingPlans';
import { trainingPlans, type TrainingPlanRow } from '../trainingPlansSchema';

const T0 = Date.parse('2026-12-10T15:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const twoDay = PLAN_TEMPLATES.find((t) => t.id === 'two-day-minimal')!.plan;

let db: Db;
beforeEach(() => {
  resetAppConfig();
  useAppConfig.setState({ trainingPlans: true, gymRepeats: true });
  db = createMemoryDb();
});

const plan = (clientId: string, extra: Partial<TrainingPlanRow> = {}): TrainingPlanRow => ({
  clientId,
  documentId: `doc${clientId}`,
  updatedAt: iso(T0),
  deletedAt: null,
  name: `Plan ${clientId}`,
  source: 'template',
  templateId: 'two-day-minimal',
  weeks: twoDay.weeks,
  days: twoDay.days,
  weekdays: null,
  lighterWeeks: twoDay.lighterWeeks ?? [],
  weekSets: twoDay.weekSets ?? [],
  lighterLoadPct: null,
  active: false,
  revision: 1,
  ...extra,
});
const insertPlans = (...rows: TrainingPlanRow[]) => db.insert(trainingPlans).values(rows).run();

let seq = 0;
const session = (extra: Record<string, unknown> = {}, done = true) => {
  seq += 1;
  return {
    clientId: `s${seq}`,
    documentId: `ds${seq}`,
    updatedAt: iso(T0),
    localDate: '2026-12-10',
    startedAt: iso(T0 - 3_600_000),
    endedAt: iso(T0),
    sequenceNo: 1,
    planWeek: 1,
    sets: [{ exerciseId: 'goblet-squat', setIndex: 1, warmup: false, weight: 20, unit: 'kg', reps: 10, done }],
    cardio: [],
    ...extra,
  };
};
const onPlan = (documentId: string, extra: Record<string, unknown> = {}) => ({ planId: documentId, planDay: 'a', planRevision: 1, planWeekNo: 1, ...extra });

describe('runnablePlan', () => {
  it('parses a stored plan with the shared schemas', () => {
    const p = runnablePlan(plan('a'))!;
    expect(p).toMatchObject({ documentId: 'doca', name: 'Plan a', revision: 1, weeks: twoDay.weeks });
    expect(p.days.map((d) => d.key)).toEqual(twoDay.days.map((d) => d.key));
  });

  it('refuses what it cannot run: no server id, a bad revision, a lift outside the library, a tombstone', () => {
    expect(runnablePlan(plan('a', { documentId: null }))).toBeNull();
    expect(runnablePlan(plan('a', { revision: 0 }))).toBeNull();
    expect(runnablePlan(plan('a', { deletedAt: iso(T0) }))).toBeNull();
    const days = JSON.parse(JSON.stringify(twoDay.days));
    days[0].lifts[0].exerciseId = 'not-a-lift';
    expect(runnablePlan(plan('a', { days }))).toBeNull();
    expect(runnablePlan(plan('a', { days: 'nope' }))).toBeNull();
  });
});

describe('activePlan', () => {
  it('is the active live plan; none, or the flag off, is the built-in plan (null)', () => {
    insertPlans(plan('a'), plan('b', { active: true }));
    expect(activePlan(db)?.clientId).toBe('b');
    useAppConfig.setState({ trainingPlans: false });
    expect(activePlan(db)).toBeNull();
  });

  it('a tombstoned or unreadable active plan is the built-in plan', () => {
    insertPlans(plan('a', { active: true, deletedAt: iso(T0) }));
    expect(activePlan(db)).toBeNull();
    insertPlans(plan('b', { active: true, days: [] }));
    expect(activePlan(db)).toBeNull();
  });

  it('two rows both active (a switch before the next pull): the latest updatedAt wins', () => {
    insertPlans(plan('a', { active: true, updatedAt: iso(T0) }), plan('b', { active: true, updatedAt: iso(T0 + 1000) }));
    expect(activePlan(db)?.clientId).toBe('b');
  });
});

describe('the plan position (§5)', () => {
  it('counts finished, live sessions on this plan with a done working set; nothing else', () => {
    insertPlans(plan('a', { active: true }));
    db.insert(workoutSessions)
      .values([
        session(onPlan('doca')),
        session(onPlan('doca'), false), // no done working set
        session({ ...onPlan('doca'), endedAt: null }), // still open
        session({ ...onPlan('doca'), deletedAt: iso(T0) }), // deleted
        session(onPlan('docb')), // another plan
        session(), // the built-in plan
        session({ repeatOf: 's1' }), // a repeat of a plan session: no plan fields
      ] as never)
      .run();
    expect(planSessionsDone(db, 'doca')).toBe(1);
    const p = activePlan(db)!;
    expect(planPosition(db, p)).toMatchObject({ done: 1, dayIndex: 1, week: 1, beyondPlan: false });
  });

  it('wraps to the next week after a pass, and stays on the last week past the plan', () => {
    insertPlans(plan('a', { active: true, weeks: 1 }));
    const days = twoDay.days.length;
    db.insert(workoutSessions)
      .values(Array.from({ length: days }, () => session(onPlan('doca'))) as never)
      .run();
    expect(planPosition(db, activePlan(db)!)).toMatchObject({ done: days, dayIndex: 0, week: 1, beyondPlan: true });
  });

  it('a custom-plan session never moves the built-in plan (shared isPlanSession)', () => {
    db.insert(workoutSessions)
      .values([session({ sequenceNo: 4 }), session({ ...onPlan('doca'), sequenceNo: 9 })] as never)
      .run();
    expect(nextSequenceNo(db)).toBe(5);
  });
});

describe('setActivePlan', () => {
  const ops = () => db.select().from(outbox).all().map((o) => [o.entity, o.clientId, o.op, o.payload]);

  it('queues active: true on the chosen plan only (the server turns the others off), and it is the active one at once', () => {
    insertPlans(plan('a', { active: true }), plan('b'));
    setActivePlan(db, 'b');
    expect(ops()).toEqual([['training_plans', 'b', 'update', { active: true }]]);
    expect(activePlanRow(db)?.clientId).toBe('b');
  });

  it('null turns every active plan off: the built-in plan runs', () => {
    insertPlans(plan('a', { active: true }), plan('b', { active: true, updatedAt: iso(T0 + 1) }), plan('c'));
    setActivePlan(db, null);
    expect(ops()).toEqual([
      ['training_plans', 'a', 'update', { active: false }],
      ['training_plans', 'b', 'update', { active: false }],
    ]);
    expect(activePlan(db)).toBeNull();
  });

  it('writes nothing when it is already in effect, for a plan that is not live, or with the flag off', () => {
    insertPlans(plan('a', { active: true }), plan('d', { deletedAt: iso(T0) }));
    setActivePlan(db, 'a');
    setActivePlan(db, 'd');
    setActivePlan(db, 'missing');
    useAppConfig.setState({ trainingPlans: false });
    setActivePlan(db, null);
    expect(ops()).toEqual([]);
  });

  it('lists live plans by name, case ignored', () => {
    insertPlans(plan('a', { name: 'upper' }), plan('b', { name: 'Arms' }), plan('c', { name: 'zed', deletedAt: iso(T0) }));
    expect(planRowsAll(db).map((r) => r.name)).toEqual(['Arms', 'upper']);
  });
});
