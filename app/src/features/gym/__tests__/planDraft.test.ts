/**
 * A custom plan's day on the gym day (training-plans.md §2a, §5, §7): the day copied at Start, the
 * plan lifts as the draft's slots, the sets, reps, rest and warm-ups the plan gives, the save's
 * plan fields and slots, and a stored draft that resumes as it was. Synthetic plan names only.
 */
import Storage from 'expo-sqlite/kv-store';
import { canDo, EQUIPMENT_DATA, PRESETS, setsInWeek } from '@nokaru/shared';

import { createMemoryDb } from '@/data/db.memory';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import type { GymRow } from '@/features/gyms/schema';
import type { LastWeight } from '../data';
import type { SlotId } from '../library';
import { createDraft, createPlanDraft, DRAFT_KEY, isOpenDraft, loadDraft, saveDraft, possibleSlots, setLighter, slotSets, toSessionInput, upgradeDraft, type GymDraft } from '../draft';
import { dayExercise, draftPlanOf, draftSlots, planCandidates, planRestSeconds, type DraftPlan } from '../planDraft';
import { startDraft, type StartInputs } from '../preview';
import { swapOptions } from '../swap';
import { answerRackAsk, rackAskOffers } from '../repeatRack';
import type { RunnablePlan } from '../trainingPlans';
import { trainingPlans } from '../trainingPlansSchema';

const T0 = Date.parse('2026-12-17T15:00:00.000Z');

const lift = (key: string, exerciseId: string, extra: Record<string, unknown> = {}) => ({
  key,
  exerciseId,
  sets: 2,
  optionalSets: 1,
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
  revision: 3,
  weeks: 4,
  days: [
    {
      key: 'a',
      name: 'Day A',
      warmupMin: 5,
      finisherMin: 0,
      lifts: [
        lift('a-legs', 'leg-press', { sets: 3, repMin: 6, repMax: 10, restSec: 120, warmup: true, startWeight: { weight: 100, unit: 'lb' } }),
        lift('a-bridge', 'glute-bridge', { sets: 2, optionalSets: 0, repMin: 10, repMax: 15, restSec: 60 }),
        lift('a-chest', 'chest-press'),
      ],
    },
    { key: 'b', name: 'Day B', warmupMin: 0, finisherMin: 0, lifts: [lift('b-row', 'seated-row')] },
  ],
  lighterWeeks: [4],
  weekSets: [{ fromWeek: 2, setsDelta: 1 }],
  weekdays: null,
  lighterLoadPct: null,
  updatedAt: new Date(T0).toISOString(),
};
const dayA = (week = 1, beyondPlan = false): DraftPlan => draftPlanOf(PLAN, { day: PLAN.days[0], week, beyondPlan });
const gymWith = (equipment: unknown): GymRow => ({ clientId: 'g1', equipment }) as unknown as GymRow;
const BIG_BOX = gymWith(PRESETS['big-box']);

const make = (opts: Partial<Parameters<typeof createPlanDraft>[0]> = {}): GymDraft =>
  createPlanDraft({ clientId: 's1', sequenceNo: 7, localDate: '2026-12-17', now: T0, gym: BIG_BOX, plan: dayA(), last: {}, ...opts });

describe('the day copied at Start', () => {
  it('takes each lift’s sets for the week (setsInWeek), its lighter version, reps, rest and warm-up flag', () => {
    const p = dayA(2);
    expect(p).toMatchObject({ planId: 'plandoc1', revision: 3, dayKey: 'a', dayName: 'Day A', weekNo: 2, weeks: 4 });
    const legs = p.lifts[0];
    expect(legs.full).toEqual(setsInWeek(PLAN, PLAN.days[0].lifts[0], 2, { lighter: false }));
    expect(legs.full.requiredSets).toBe(4); // 3 + the week-2 delta
    expect(legs.lighter.requiredSets).toBe(3);
    expect(legs.lighter.optionalSets).toBe(0);
    expect(legs).toMatchObject({ repMin: 6, repMax: 10, restSec: 120, warmup: true, startWeight: { weight: 100, unit: 'lb' } });
    // A scheduled lighter week is lighter even without the user's choice
    expect(dayA(4).lifts[0].full.requiredSets).toBe(3);
  });
});

describe('the week\'s reps (plan-week-values.md §1, #1003)', () => {
  const WEEKLY: RunnablePlan = {
    ...PLAN,
    days: [{ ...PLAN.days[0], lifts: [lift('a-legs', 'leg-press', { repMin: 8, repMax: 12, repsByWeek: [{ fromWeek: 3, repMin: 4, repMax: 6 }] }), PLAN.days[0].lifts[1]] }],
  };
  const at = (week: number, weekReps?: boolean) => draftPlanOf(WEEKLY, { day: WEEKLY.days[0], week, beyondPlan: false }, { weekReps }).lifts;

  it('with planWeekReps: each lift takes the week\'s range (repsInWeek), and a lift without entries its own', () => {
    expect(at(2, true)[0]).toMatchObject({ repMin: 8, repMax: 12 });
    expect(at(3, true)[0]).toMatchObject({ repMin: 4, repMax: 6 });
    expect(at(4, true)[0]).toMatchObject({ repMin: 4, repMax: 6 });
    expect(at(3, true)[1]).toMatchObject({ repMin: 10, repMax: 15 });
    // The card and the hint read the copied range
    expect(dayExercise({ plan: draftPlanOf(WEEKLY, { day: WEEKLY.days[0], week: 3, beyondPlan: false }, { weekReps: true }) }, 'leg-press')?.repRange).toEqual([4, 6]);
  });

  it('without it: the lift\'s own range, whatever the week', () => {
    expect(at(3)[0]).toMatchObject({ repMin: 8, repMax: 12 });
    expect(at(3, false)[0]).toMatchObject({ repMin: 8, repMax: 12 });
  });

  it('Start follows app-config planWeekReps', () => {
    resetAppConfig();
    const db = createMemoryDb();
    const fromOne: RunnablePlan = { ...PLAN, days: [{ ...PLAN.days[0], lifts: [lift('a-legs', 'leg-press', { repsByWeek: [{ fromWeek: 1, repMin: 5, repMax: 7 }] })] }] };
    db.insert(trainingPlans)
      .values({ ...fromOne, active: true, source: 'scratch', templateId: null } as never)
      .run();
    const inputs: StartInputs = { sequenceNo: 8, localDate: '2026-12-17', now: T0, gym: BIG_BOX, lastUsed: {} as never, lastAt: {}, last: {}, holdIncrease: false, lighter: false };
    useAppConfig.setState({ trainingPlans: true });
    expect(startDraft(db, 's1', inputs).plan?.lifts[0]).toMatchObject({ repMin: 8, repMax: 12 });
    useAppConfig.setState({ planWeekReps: true });
    expect(startDraft(db, 's1', inputs).plan?.lifts[0]).toMatchObject({ repMin: 5, repMax: 7 });
    resetAppConfig();
  });
});

describe('createPlanDraft', () => {
  it('makes the day’s lifts the draft’s slots, in plan order, with the plan’s sets, reps and warm-ups', () => {
    const d = make();
    expect(draftSlots(d)).toEqual(['leg-press', 'glute-bridge', 'chest-press']);
    expect(d.sequenceNo).toBe(7);
    const legs = d.exercises['leg-press' as SlotId];
    expect(legs.sets.map((s) => [s.warmup, s.setIndex, s.reps])).toEqual([
      [true, 0, expect.any(Number)],
      [false, 1, 6],
      [false, 2, 6],
      [false, 3, 6],
    ]);
    // No warm-up row on a lift the plan doesn't flag (the first lift started gets one: warmupSync)
    expect(d.exercises['glute-bridge' as SlotId].sets.every((s) => !s.warmup)).toBe(true);
    expect(slotSets(d, 'glute-bridge' as never)).toEqual({ requiredSets: 2, maxSets: 2 });
    expect(dayExercise(d, 'glute-bridge')).toMatchObject({ slot: 'glute-bridge', repRange: [10, 15], warmupSet: false });
    expect(planRestSeconds(d, 'leg-press')).toBe(120);
    expect(planRestSeconds({}, 'leg-press')).toBeUndefined();
  });

  it('starts from the plan’s startWeight only with no history for the plan lift', () => {
    expect(make().exercises['leg-press' as SlotId]).toMatchObject({ weightText: '100', unit: 'lb' });
    const last = { 'leg-press': { weight: 140, unit: 'lb' as const, reps: [12, 12], sequenceNo: 3, sets: [] } } as unknown as Record<string, LastWeight>;
    expect(make({ last }).exercises['leg-press' as SlotId].weightText).not.toBe('100');
  });

  it('a lift this gym can’t do is swapped from its slot’s candidates, else Not set up; a swap is never another lift of the day', () => {
    const none = make({ gym: gymWith({}) });
    for (const k of draftSlots(none)) {
      const x = none.exercises[k];
      if (canDo({}, k)) expect(x.exercise).toBe(k);
      else expect(x.exercise === null ? x.status : 'swap-or-main').toBe(planCandidates(none, k).some((id) => canDo({}, id)) ? 'swap-or-main' : 'skip');
    }
    const fam = EQUIPMENT_DATA.slotCandidates['leg-press'] as readonly string[];
    expect(planCandidates(make(), 'leg-press')).toEqual(['leg-press', ...fam.filter((id) => id !== 'leg-press')]);
    // chest-press's family doesn't offer leg-press or glute-bridge (lifts of the same day)
    expect(planCandidates(make(), 'chest-press')).not.toEqual(expect.arrayContaining(['leg-press']));
    // The swap sheet offers the plan lift's own family
    expect(swapOptions(make(), 'leg-press' as never).map((e) => e.id)).toEqual(fam.filter((id) => id !== 'leg-press' && canDo(PRESETS['big-box'], id)));
  });

  it('Go lighter today uses the plan’s lighter version, and back', () => {
    const d = createPlanDraft({ clientId: 's1', sequenceNo: 7, localDate: '2026-12-17', now: T0, gym: BIG_BOX, plan: dayA(2), last: {} });
    const working = (x: GymDraft) => x.exercises['leg-press' as SlotId].sets.filter((s) => !s.warmup).length;
    expect(working(d)).toBe(4);
    const light = setLighter(d, true);
    expect(working(light)).toBe(3);
    expect(working(setLighter(light, false))).toBe(4);
  });
});

describe('saving a plan session (§5)', () => {
  const tickAll = (d: GymDraft, key: string): GymDraft => ({
    ...d,
    exercises: { ...d.exercises, [key]: { ...d.exercises[key as SlotId], sets: d.exercises[key as SlotId].sets.map((s) => ({ ...s, done: true, doneAt: T0 })) } },
  });

  it('writes the four plan fields, each set under its plan lift (swapId when swapped), and a slot per plan lift', () => {
    let d = make();
    d = tickAll(d, 'leg-press');
    d = { ...d, exercises: { ...d.exercises, ['chest-press' as SlotId]: { ...d.exercises['chest-press' as SlotId], exercise: 'db-bench', status: 'swap' } } };
    d = tickAll(d, 'chest-press');
    const input = toSessionInput(d, T0 + 60_000);
    expect(input).toMatchObject({ planId: 'plandoc1', planDay: 'a', planRevision: 3, planWeekNo: 1, sequenceNo: 7 });
    expect(new Set(input.sets.map((s) => s.exerciseId))).toEqual(new Set(['leg-press', 'glute-bridge', 'chest-press']));
    expect(input.sets.filter((s) => s.exerciseId === 'chest-press').every((s) => s.swapId === 'db-bench')).toBe(true);
    expect(input.slots).toEqual([
      { exerciseId: 'leg-press', outcome: 'done', order: 1 },
      { exerciseId: 'glute-bridge', outcome: 'skipped', reason: 'other' },
      { exerciseId: 'chest-press', outcome: 'swapped', order: 3, reason: 'preference' },
    ]);
  });

  it('a built-in session keeps its body: no plan fields', () => {
    const d = createDraft({ clientId: 's2', sequenceNo: 7, localDate: '2026-12-17', now: T0, gym: BIG_BOX, lastUsed: {} as never, last: {} });
    const input = toSessionInput(d, T0);
    for (const k of ['planId', 'planDay', 'planRevision', 'planWeekNo']) expect(input).not.toHaveProperty(k);
  });
});

describe('a stored plan draft', () => {
  it('resumes exactly as it was', () => {
    const d = make();
    expect(upgradeDraft(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(possibleSlots(upgradeDraft(JSON.parse(JSON.stringify(d)))!)).toEqual(['leg-press', 'glute-bridge', 'chest-press']);
  });

  it('is dropped when its plan can’t be read, when a lift is missing, or with a repeat', () => {
    const raw = JSON.parse(JSON.stringify(make()));
    expect(upgradeDraft({ ...raw, plan: { ...raw.plan, lifts: [{ ...raw.plan.lifts[0], exerciseId: 'not-a-lift' }] } })).toBeNull();
    const { ['glute-bridge']: _gone, ...fewer } = raw.exercises;
    expect(upgradeDraft({ ...raw, exercises: fewer })).toBeNull();
    expect(upgradeDraft({ ...raw, repeatOf: 'c0000000-0000-4000-8000-000000000001' })).toBeNull();
  });

  it('is open while its number is the highest built-in one, as a repeat', () => {
    const d = make({ sequenceNo: 7 });
    expect(isOpenDraft(d, 8)).toBe(true);
    expect(isOpenDraft(d, 9)).toBe(false);
  });
});

describe('startDraft', () => {
  const inputs: StartInputs = { sequenceNo: 8, localDate: '2026-12-17', now: T0, gym: BIG_BOX, lastUsed: {} as never, lastAt: {}, last: {}, holdIncrease: false, lighter: false };
  beforeEach(() => resetAppConfig());

  it('runs the active plan’s next day, numbered as the highest built-in session; without one, the built-in plan', () => {
    const db = createMemoryDb();
    useAppConfig.setState({ trainingPlans: true });
    expect(startDraft(db, 's1', inputs).plan).toBeUndefined();
    db.insert(trainingPlans)
      .values({ ...PLAN, active: true, source: 'scratch', templateId: null } as never)
      .run();
    const d = startDraft(db, 's1', inputs);
    expect(d.plan).toMatchObject({ planId: 'plandoc1', dayKey: 'a', weekNo: 1 });
    expect(d.sequenceNo).toBe(7);
    useAppConfig.setState({ trainingPlans: false });
    expect(startDraft(db, 's1', inputs).plan).toBeUndefined();
  });
});

describe('#1151: a plan lift that needs only the rack\'s safeties asks the rack question at Start', () => {
  const BENCH: RunnablePlan = { ...PLAN, days: [{ ...PLAN.days[0], lifts: [lift('a-bench', 'barbell-bench-press', { sets: 3, warmup: true }), lift('a-chest', 'chest-press')] }] };
  const gymWith = (rack: Record<string, unknown> | null): GymRow => {
    const equipment: Record<string, unknown> = { ...(JSON.parse(JSON.stringify(PRESETS['big-box'])) as Record<string, unknown>), barbell: {} };
    if (rack) equipment.rack = rack;
    else delete equipment.rack;
    return gymWith0(equipment);
  };
  const gymWith0 = (equipment: unknown): GymRow => ({ clientId: 'g1', equipment }) as unknown as GymRow;
  const start = (gym: GymRow) => createPlanDraft({ clientId: 's1', sequenceNo: 7, localDate: '2026-12-17', now: T0, gym, plan: draftPlanOf(BENCH, { day: BENCH.days[0], week: 1, beyondPlan: false }), last: {} });

  it('a rack not known to have safeties: the lift isn\'t taken, the question is offered, and kept across a reload', () => {
    for (const rack of [{ safeties: false }, {}]) {
      const d = start(gymWith(rack));
      expect(d.exercises['barbell-bench-press' as SlotId].exercise).not.toBe('barbell-bench-press');
      expect(rackAskOffers(d)).toEqual([{ slot: 'barbell-bench-press', lift: 'barbell-bench-press' }]);
      saveDraft(d);
      expect(loadDraft()?.rackAsk).toEqual([{ slot: 'barbell-bench-press', lift: 'barbell-bench-press' }]);
      Storage.removeItemSync(DRAFT_KEY);
    }
  });

  it('Yes builds the lift as Start would have (its sets and warm-up) and marks the rack; No or Not sure leaves it', () => {
    const d = start(gymWith({ safeties: false }));
    const yes = answerRackAsk(d, true);
    expect(yes.rackAsk).toBeUndefined();
    const x = yes.exercises['barbell-bench-press' as SlotId];
    expect(x).toMatchObject({ exercise: 'barbell-bench-press', status: 'main' });
    expect(x.sets.filter((s) => !s.warmup)).toHaveLength(3);
    expect(x.sets.some((s) => s.warmup)).toBe(true);
    expect((yes.equipment as Record<string, { safeties?: boolean }>).rack?.safeties).toBe(true);
    const no = answerRackAsk(d, false);
    expect(no.rackAsk).toBeUndefined();
    expect(no.exercises['barbell-bench-press' as SlotId]).toEqual(d.exercises['barbell-bench-press' as SlotId]);
  });

  it('never asked: safeties already Yes (the lift is taken), or no rack at all', () => {
    const withSafeties = start(gymWith({ safeties: true }));
    expect(withSafeties.rackAsk).toBeUndefined();
    expect(withSafeties.exercises['barbell-bench-press' as SlotId].exercise).toBe('barbell-bench-press');
    expect(start(gymWith(null)).rackAsk).toBeUndefined();
  });
});
