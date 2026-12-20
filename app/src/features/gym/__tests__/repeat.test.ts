/**
 * "Do this again" (P14 phase 1): the repeat draft built from a saved session, its two fill modes,
 * and the plan never advancing (PM ruling 1: a repeat reuses the current highest plan sequenceNo
 * and its planWeek, so nextSequenceNo is the same before and after it is saved). Phase 2
 * (gym-repeats.md): the saved row names its source (`repeatOf`), and with the server's
 * `gymRepeats` only plan sessions count toward the next number; both modes are run.
 */
import Storage from 'expo-sqlite/kv-store';
import { sql } from 'drizzle-orm';
import { PRESETS, SLOTS, setsFor, weekOf } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { familiesNeededBy, removeFamily } from '@/features/gyms/equipment';
import type { GymRow } from '@/features/gyms/schema';
import { startLinkTarget } from '@/features/widget/startLink';
import { lastWeights, nextSequenceNo, saveSession, type LastWeight, type SessionDraftInput } from '../data';
import {
  changeGym,
  createRepeatDraft,
  DRAFT_KEY,
  isOpenDraft,
  loadDraft,
  prefill,
  reselect,
  repeatPlanOf,
  requiredSetLeft,
  saveDraft,
  slotOrder,
  slotSets,
  toggleSetDone,
  toSessionInput,
  upgradeDraft,
  type GymDraft,
} from '../draft';
import { initDraft } from '../GymDayScreen';
import { draftOpen } from '../preview';
import { resetReadinessCache, setReadiness } from '../readiness';
import { syncWarmups } from '../warmupSync';
import { buildRepeatDraft, canRepeat, repeatHeader, repeatHref, repeatRequestOf, repeatSourceOf, savedRepeatTitle } from '../repeat';
import { recentRow } from '../MoveSummary';
import { sessionById } from '../reviewData';
import { answerRackAsk, rackAskOffers } from '../repeatRack';
import type { SlotId } from '../library';
import type { WorkoutSet } from '../schema';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));

const UUID = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.parse('2026-12-02T18:00:00.000Z');

const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 100,
  unit: 'lb',
  reps: 10,
  done: true,
  ...o,
});

function session(seq: number, sets: WorkoutSet[], over: Partial<SessionDraftInput> = {}): SessionDraftInput {
  const day = String(10 + seq).padStart(2, '0');
  return {
    clientId: UUID(seq),
    localDate: `2026-11-${day}`,
    startedAt: `2026-11-${day}T18:00:00.000Z`,
    endedAt: `2026-11-${day}T18:50:00.000Z`,
    sequenceNo: seq,
    sets,
    cardio: [{ kind: 'warmup', minutes: 5 }],
    ...over,
  };
}

/**
 * The session repeated below: chest press (as db-bench) saved BEFORE leg press, seated row as the
 * cable row, three working sets of leg press with its warm-up (the third, ticked, is week 3's optional
 * one), lat pulldown and the rest skipped.
 */
const SOURCE_SETS: WorkoutSet[] = [
  set('chest-press', 1, { swapId: 'db-bench', weight: 30 }),
  set('chest-press', 2, { swapId: 'db-bench', weight: 35, reps: 8 }),
  set('leg-press', 0, { warmup: true, weight: 60 }),
  set('leg-press', 1, { weight: 120 }),
  set('leg-press', 2, { weight: 130 }),
  set('leg-press', 3, { weight: 130 }),
  set('seated-row', 1, { swapId: 'cable-row', weight: 50 }),
];
const SOURCE = { clientId: UUID(99), sequenceNo: 7, localDate: '2026-12-01', sets: SOURCE_SETS };

const bigBox = (): GymRow => ({ clientId: 'g-big', equipment: PRESETS['big-box'] }) as unknown as GymRow;

const build = (o: Partial<Parameters<typeof createRepeatDraft>[0]> = {}): GymDraft =>
  createRepeatDraft({
    source: SOURCE,
    fill: 'next',
    clientId: UUID(500),
    sequenceNo: 12,
    localDate: '2026-12-02',
    now: NOW,
    gym: bigBox(),
    last: {},
    ...o,
  });

const working = (d: GymDraft, slot: string) => d.exercises[slot as SlotId].sets.filter((s) => !s.warmup).length;
const warmups = (d: GymDraft, slot: string) => d.exercises[slot as SlotId].sets.filter((s) => s.warmup).length;

beforeEach(() => {
  setClock(() => NOW);
  Storage.removeItemSync(DRAFT_KEY);
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  setClock(null);
  setIdSource(null);
  Storage.removeItemSync(DRAFT_KEY);
});

describe('building the repeat draft', () => {
  it("keeps that session's order, then the slots it skipped (left out), in program order", () => {
    const d = build();
    expect(slotOrder(d)).toEqual(['chest-press', 'leg-press', 'seated-row', ...SLOTS.filter((s) => !['chest-press', 'leg-press', 'seated-row'].includes(s))]);
    for (const slot of SLOTS.filter((s) => !['chest-press', 'leg-press', 'seated-row'].includes(s))) {
      expect(d.exercises[slot as SlotId]).toMatchObject({ exercise: null, sets: [], skippedForSession: true });
    }
  });

  it('in program order it stores no order at all (as a plan session)', () => {
    const d = build({ source: { ...SOURCE, sets: SOURCE_SETS.filter((s) => s.exerciseId !== 'chest-press') } });
    expect(d.order).toBeUndefined();
  });

  it('each slot gets its own working-set count (a ticked optional one counts), and the warm-up set by the usual rule', () => {
    const d = build();
    expect(working(d, 'leg-press')).toBe(3);
    expect(working(d, 'chest-press')).toBe(2);
    expect(working(d, 'seated-row')).toBe(1);
    // The rule: a warm-up set where the slot's main exercise has one (leg press, seated row), not chest press
    expect(warmups(d, 'leg-press')).toBe(1);
    expect(warmups(d, 'seated-row')).toBe(1);
    expect(warmups(d, 'chest-press')).toBe(0);
    // Nothing ticked, the set indexes 1..n
    expect(d.exercises['leg-press' as SlotId].sets.map((s) => [s.setIndex, s.warmup, s.done])).toEqual([
      [0, true, false],
      [1, false, false],
      [2, false, false],
      [3, false, false],
    ]);
    // Those counts are the slots' required sets in the gym day
    expect(slotSets(d, 'leg-press' as SlotId).requiredSets).toBe(3);
    expect(slotSets(d, 'seated-row' as SlotId).requiredSets).toBe(1);
  });

  it("warm-ups by the #466 rule: the repeat's first lift (its order) gets one too, Off removes the untouched ones", () => {
    const d = syncWarmups(build({ last: { 'db-bench': { weight: 30, unit: 'lb', reps: [10], sequenceNo: 7, sets: [], previousTop: null } } }), { mode: 'auto' });
    // Chest press (as db-bench) comes first in this repeat: it has no library warm-up, but is the first lift
    expect(warmups(d, 'chest-press')).toBeGreaterThanOrEqual(1);
    expect(warmups(d, 'leg-press')).toBeGreaterThanOrEqual(1);
    const off = syncWarmups(build(), { mode: 'off' });
    for (const slot of ['chest-press', 'leg-press', 'seated-row']) expect(warmups(off, slot)).toBe(0);
    // Working-set counts are untouched by the warm-up rule
    expect(working(d, 'leg-press')).toBe(3);
  });

  it('a swap is repeated as the exercise actually done when today’s gym can do it', () => {
    const d = build();
    expect(d.exercises['chest-press' as SlotId]).toMatchObject({ exercise: 'db-bench', status: 'lastUsed' });
    expect(d.exercises['seated-row' as SlotId].exercise).toBe('cable-row');
    expect(d.exercises['leg-press' as SlotId].exercise).toBe('leg-press');
  });

  it("re-checks each lift against today's gym: one it can't do gets the usual swap (selectExercise)", () => {
    const noCable = { clientId: 'g-small', equipment: removeFamily(PRESETS['big-box'] as never, familiesNeededBy('cable-row')[0]) } as unknown as GymRow;
    const d = build({ gym: noCable });
    const row = d.exercises['seated-row' as SlotId];
    expect(row.exercise).not.toBe('cable-row');
    expect(row.exercise).not.toBeNull();
    // Still the repeat's count for the slot
    expect(working(d, 'seated-row')).toBe(1);
    expect(d.gymClientId).toBe('g-small');
  });

  describe('a slot swapped to a lift-library lift (QA 2 on 1.9.2: barbell row came back as seated row)', () => {
    const libSets: WorkoutSet[] = [
      set('chest-press', 1, { swapId: 'barbell-bench-press', weight: 95 }),
      set('chest-press', 2, { swapId: 'barbell-bench-press', weight: 105 }),
      set('seated-row', 1, { swapId: 'barbell-row', weight: 75 }),
    ];
    const libSource = { ...SOURCE, sets: libSets };
    const gymWith = (rack: Record<string, unknown> | null): GymRow => {
      // The big-box preset with a barbell (it has none), and the rack as given
      const equipment: Record<string, unknown> = { ...(JSON.parse(JSON.stringify(PRESETS['big-box'])) as Record<string, unknown>), barbell: {} };
      if (rack) equipment.rack = rack;
      else delete equipment.rack;
      return { clientId: 'g-big', equipment } as unknown as GymRow;
    };

    it('comes back as that lift while today’s gym can do it, with its weights from the saved sets', () => {
      const d = build({ source: libSource, fill: 'same', gym: gymWith({ safeties: true }) });
      expect(d.exercises['seated-row' as SlotId]).toMatchObject({ exercise: 'barbell-row', status: 'swap', weightText: '75' });
      const bench = d.exercises['chest-press' as SlotId];
      expect(bench).toMatchObject({ exercise: 'barbell-bench-press', status: 'swap', weightText: '105' });
      expect(bench.sets.filter((s) => !s.warmup).map((s) => s.weight)).toEqual([95, undefined]);
      // Saved as the library lift again
      const input = toSessionInput(d, NOW);
      expect(input.sets.filter((s) => s.exerciseId === 'chest-press' && !s.warmup).map((s) => [s.swapId, s.weight])).toEqual([
        ['barbell-bench-press', 95],
        ['barbell-bench-press', 105],
      ]);
    });

    it('#1004: behind the safeties gate on a rack this gym has, the slot starts as its own lift and the bench is offered', () => {
      for (const rack of [{ safeties: false }, {}]) {
        const d = build({ source: libSource, gym: gymWith(rack) });
        // Never the bench without a Yes (QA 2 on #1110)
        expect(d.exercises['chest-press' as SlotId]).toMatchObject({ exercise: 'chest-press', status: 'main' });
        expect(d.rackAsk).toEqual([{ slot: 'chest-press', lift: 'barbell-bench-press' }]);
        expect(rackAskOffers(d)).toEqual([{ slot: 'chest-press', lift: 'barbell-bench-press' }]);
        // The row needs no rack: it comes back, not asked about
        expect(d.exercises['seated-row' as SlotId].exercise).toBe('barbell-row');
        // Kept across a reload, until answered
        saveDraft(d);
        expect(loadDraft()?.rackAsk).toEqual([{ slot: 'chest-press', lift: 'barbell-bench-press' }]);
      }
    });

    it('#1004: Yes swaps in the bench and marks the session\'s rack; No or Not sure keeps the chest press', () => {
      const d = build({ source: libSource, gym: gymWith({ safeties: false }) });
      const yes = answerRackAsk(d, true);
      expect(yes.rackAsk).toBeUndefined();
      expect(yes.exercises['chest-press' as SlotId]).toMatchObject({ exercise: 'barbell-bench-press', status: 'swap' });
      expect((yes.equipment as Record<string, { safeties?: boolean }>).rack?.safeties).toBe(true);
      const no = answerRackAsk(d, false);
      expect(no.rackAsk).toBeUndefined();
      expect(no.exercises['chest-press' as SlotId]).toMatchObject({ exercise: 'chest-press', status: 'main' });
      expect(no.exercises['seated-row' as SlotId].exercise).toBe('barbell-row');
    });

    it('#1004 (QA 2 on #1110): a set ticked while the question is up is the chest press, and a later Yes never swaps it', () => {
      const d = build({ source: libSource, gym: gymWith({ safeties: false }) });
      const sets = d.exercises['chest-press' as SlotId].sets;
      const row = sets.findIndex((s) => !s.warmup);
      const ticked = { ...d, exercises: { ...d.exercises, ['chest-press']: { ...d.exercises['chest-press' as SlotId], sets: toggleSetDone(sets, row, NOW) } } } as GymDraft;
      expect(toSessionInput(ticked, NOW).sets.find((s) => s.exerciseId === 'chest-press' && s.done)).not.toHaveProperty('swapId');
      expect(rackAskOffers(ticked)).toEqual([]);
      const yes = answerRackAsk(ticked, true);
      expect(yes.exercises['chest-press' as SlotId].exercise).toBe('chest-press');
    });

    it('#1004: a gym with no rack gets the usual pick, never asked', () => {
      const d = build({ source: libSource, gym: gymWith(null) });
      expect(d.exercises['chest-press' as SlotId].exercise).not.toBe('barbell-bench-press');
      expect(d.rackAsk).toBeUndefined();
    });

    it('a gym that can’t do it at all gets the usual pick, as before', () => {
      // The big-box preset as it is: no barbell
      const noBarbell = { clientId: 'g-small', equipment: PRESETS['big-box'] } as unknown as GymRow;
      const d = build({ source: libSource, gym: noBarbell });
      expect(d.exercises['seated-row' as SlotId].exercise).not.toBe('barbell-row');
      expect(d.exercises['seated-row' as SlotId].exercise).not.toBeNull();
    });

    describe('moved to another gym before the first set (changeGym; QA 2 on #837)', () => {
      const everySlot = Object.fromEntries(SLOTS.map((x) => [x, x])) as Record<SlotId, string | null>;
      const gymB = (rack: Record<string, unknown> | null): GymRow => ({ ...gymWith(rack), clientId: 'g-b' }) as unknown as GymRow;

      it('the same rule at the new gym: the library lift stays where that gym can do it, with its weights', () => {
        const d = build({ source: libSource, fill: 'same', gym: gymWith({ safeties: true }) });
        const moved = changeGym(d, { gym: gymB({ safeties: true }), lastUsed: everySlot, last: {} });
        expect(moved.gymClientId).toBe('g-b');
        expect(moved.exercises['chest-press' as SlotId]).toMatchObject({ exercise: 'barbell-bench-press', weightText: '105' });
        expect(moved.exercises['seated-row' as SlotId]).toMatchObject({ exercise: 'barbell-row', weightText: '75' });
      });

      it('a new gym whose rack isn’t marked as catching the bar, or with no barbell, falls back', () => {
        const d = build({ source: libSource, gym: gymWith({ safeties: true }) });
        const notSure = changeGym(d, { gym: gymB({}), lastUsed: everySlot, last: {} });
        expect(notSure.exercises['chest-press' as SlotId].exercise).not.toBe('barbell-bench-press');
        expect(notSure.exercises['seated-row' as SlotId].exercise).toBe('barbell-row');
        const plain = changeGym(d, { gym: { clientId: 'g-c', equipment: PRESETS['big-box'] } as unknown as GymRow, lastUsed: everySlot, last: {} });
        expect(plain.exercises['seated-row' as SlotId].exercise).not.toBe('barbell-row');
        expect(plain.exercises['seated-row' as SlotId].exercise).not.toBeNull();
        // And back at a gym that can: the repeat's pick again
        expect(changeGym(plain, { gym: gymB({ safeties: true }), lastUsed: everySlot, last: {} }).exercises['seated-row' as SlotId].exercise).toBe('barbell-row');
      });
    });

    it('Not at this gym for another slot keeps a library lift picked mid-session (reselect)', () => {
      const d = build({ source: libSource, gym: gymWith({ safeties: true }) });
      expect(d.exercises['seated-row' as SlotId].exercise).toBe('barbell-row');
      // The leg press machine leaves the session's snapshot: every slot re-selects
      const after = reselect({ ...d, equipment: removeFamily(d.equipment as never, familiesNeededBy('leg-press')[0]) });
      expect(after.exercises['seated-row' as SlotId].exercise).toBe('barbell-row');
      expect(after.exercises['chest-press' as SlotId].exercise).toBe('barbell-bench-press');
      // Marked busy, it gives way to the slot's own pick
      const busy = reselect({ ...d, busy: ['barbell-row'] });
      expect(busy.exercises['seated-row' as SlotId].exercise).not.toBe('barbell-row');
    });
  });

  it('carries repeatOf and its plan, a fresh clientId, and idle warm-up and finisher', () => {
    const d = build();
    expect(d.repeatOf).toBe(SOURCE.clientId);
    expect(d.repeat).toMatchObject({ sequenceNo: 7, localDate: '2026-12-01', fill: 'next' });
    expect(d.clientId).toBe(UUID(500));
    expect(d.warmup).toEqual({ endAt: null, startedAt: null, doneMinutes: null });
    expect(d.finisher).toEqual({ endAt: null, startedAt: null, doneMinutes: null });
    expect(d.rest).toBeNull();
  });

  it('only lifts with a done working set are repeated: one shown but not started, or only warmed up, is left out', () => {
    const sets: WorkoutSet[] = [
      ...SOURCE_SETS,
      // Lat pulldown shown, never started (saved unticked)
      set('lat-pulldown', 1, { done: false, reps: null }),
      set('lat-pulldown', 2, { done: false, reps: null }),
      // Shoulder press: its warm-up ticked, no working set
      set('shoulder-press', 0, { warmup: true, weight: 20 }),
      set('shoulder-press', 1, { done: false, reps: null }),
    ];
    const { plan } = repeatPlanOf({ ...SOURCE, sets }, 'next');
    expect(Object.keys(plan.picks).sort()).toEqual(['chest-press', 'leg-press', 'seated-row']);
    expect(plan.sets).toEqual({ 'chest-press': 2, 'leg-press': 3, 'seated-row': 1 });
    const d = build({ source: { ...SOURCE, sets } });
    for (const slot of ['lat-pulldown', 'shoulder-press']) {
      expect(d.exercises[slot as SlotId]).toMatchObject({ exercise: null, sets: [], skippedForSession: true });
    }
    expect(d.exercises['leg-press' as SlotId].exercise).toBe('leg-press');
  });

  it('an optional set added and never ticked is left out; an unticked required set still comes back (PM after #828)', () => {
    // Session 7 is week 3: leg press and chest press need 2 working sets, seated row 2 (+1 optional)
    const sets: WorkoutSet[] = [
      set('leg-press', 1, { weight: 120 }),
      set('leg-press', 2, { weight: 130 }),
      // The optional third, added and left unticked
      set('leg-press', 3, { weight: 130, reps: null, done: false }),
      set('chest-press', 1, { weight: 40 }),
      // The second required set, never ticked
      set('chest-press', 2, { weight: 40, reps: null, done: false }),
    ];
    const { plan } = repeatPlanOf({ ...SOURCE, sets }, 'same');
    expect(plan.sets).toEqual({ 'leg-press': 2, 'chest-press': 2 });
    expect(plan.setWeights?.['leg-press'].weights).toEqual([120, 130]);
    const d = build({ source: { ...SOURCE, sets }, fill: 'same' });
    expect(working(d, 'leg-press')).toBe(2);
    expect(working(d, 'chest-press')).toBe(2);
    expect(toSessionInput(d, NOW).sets.filter((s) => s.exerciseId === 'leg-press' && !s.warmup).map((s) => s.weight)).toEqual([120, 130]);
  });

  it('canRepeat: needs at least one lift with a done working set (else the button is hidden)', () => {
    const row = (sets: WorkoutSet[]) => ({ sets, sequenceNo: 3, deletedAt: null });
    expect(canRepeat(row(SOURCE_SETS))).toBe(true);
    expect(canRepeat(row([set('leg-press', 1, { done: false, reps: null }), set('chest-press', 1, { done: false, reps: null })]))).toBe(false);
    expect(canRepeat(row([set('leg-press', 0, { warmup: true }), set('leg-press', 1, { done: false, reps: null })]))).toBe(false);
    expect(canRepeat(row([]))).toBe(false);
    expect(canRepeat({ ...row(SOURCE_SETS), deletedAt: '2026-12-01T00:00:00.000Z' })).toBe(false);
  });

  it('repeatPlanOf: top done working weight per exercise (the swap id when swapped)', () => {
    const { plan } = repeatPlanOf(SOURCE, 'same');
    expect(plan.weights).toEqual({
      'db-bench': { weight: 35, unit: 'lb' },
      'leg-press': { weight: 130, unit: 'lb' },
      'cable-row': { weight: 50, unit: 'lb' },
    });
    expect(plan.picks).toEqual({ 'chest-press': 'db-bench', 'leg-press': 'leg-press', 'seated-row': 'cable-row' });
  });
});

describe('the two fill modes', () => {
  const last: Record<string, LastWeight> = {
    'leg-press': { weight: 140, unit: 'lb', reps: [12, 12, 12], sequenceNo: 11, sets: [set('leg-press', 1, { weight: 140, reps: 12 }), set('leg-press', 2, { weight: 140, reps: 12 }), set('leg-press', 3, { weight: 140, reps: 12 })], previousTop: null },
  };

  it('Suggest next (default): the usual suggestion per exercise id, as a plan session pre-fills it', () => {
    const d = build({ fill: 'next', last });
    expect(d.exercises['leg-press' as SlotId].weightText).toBe(prefill(last, 'leg-press').weightText);
    expect(d.exercises['leg-press' as SlotId].weightText).not.toBe('130');
    expect(d.suggested).toBe(true);
    // No history for the swap: blank, as a plan session's first time
    expect(d.exercises['chest-press' as SlotId].weightText).toBe(prefill(last, 'db-bench').weightText);
  });

  it("Same as last time: each working set takes that session's own weight (per-set weights); the warm-up follows the lift", () => {
    const d = build({ fill: 'same', last });
    const leg = d.exercises['leg-press' as SlotId];
    // 120, 130, 130 then: Set 1 keeps its own 120; Sets 2 and 3 follow the lift's 130
    expect(leg.sets.filter((s) => !s.warmup).map((s) => [s.setIndex, s.weight, s.adjusted])).toEqual([
      [1, 120, true],
      [2, undefined, undefined],
      [3, undefined, undefined],
    ]);
    expect(leg.sets.filter((s) => s.warmup).every((s) => s.weight === undefined && !s.adjusted)).toBe(true);
    expect(d.exercises['chest-press' as SlotId].sets.filter((s) => !s.warmup).map((s) => s.weight)).toEqual([30, undefined]);
    // Saved as each set's own weight
    const input = toSessionInput(d, NOW);
    expect(input.sets.filter((s) => s.exerciseId === 'leg-press' && !s.warmup).map((s) => s.weight)).toEqual([120, 130, 130]);
    expect(input.sets.filter((s) => s.exerciseId === 'chest-press').map((s) => s.weight)).toEqual([30, 35]);
    // Suggest next: the lift's weight on every set, as before
    const next = build({ fill: 'next', last });
    expect(next.exercises['leg-press' as SlotId].sets.every((s) => s.weight === undefined)).toBe(true);
  });

  it('Same as last time held by the readiness check: the held suggestion on every set, no per-set weights', () => {
    const light: Record<string, LastWeight> = { 'leg-press': { ...last['leg-press'], weight: 110, sets: [set('leg-press', 1, { weight: 110, reps: 12 })], reps: [12] } };
    const held = build({ fill: 'same', last: light, holdIncrease: true }).exercises['leg-press' as SlotId];
    expect(held.weightText).not.toBe('130');
    expect(held.sets.every((s) => s.weight === undefined && !s.adjusted)).toBe(true);
    // Not held (the session's top is under the hold): its per-set weights as usual
    const heavy: Record<string, LastWeight> = { 'leg-press': { ...last['leg-press'], weight: 200 } };
    const kept = build({ fill: 'same', last: heavy, holdIncrease: true }).exercises['leg-press' as SlotId];
    expect(kept.sets.filter((s) => !s.warmup).map((s) => s.weight)).toEqual([120, undefined, undefined]);
  });

  it("Same as last time: that session's top working weight per exercise", () => {
    const d = build({ fill: 'same', last });
    expect(d.exercises['leg-press' as SlotId]).toMatchObject({ weightText: '130', unit: 'lb' });
    expect(d.exercises['chest-press' as SlotId].weightText).toBe('35');
    expect(d.exercises['seated-row' as SlotId].weightText).toBe('50');
    expect(d.suggested).toBeUndefined();
  });

  it('Same as last time, a lift swapped today: the suggestion for what is done instead', () => {
    const noCable = { clientId: 'g-small', equipment: removeFamily(PRESETS['big-box'] as never, familiesNeededBy('cable-row')[0]) } as unknown as GymRow;
    const d = build({ fill: 'same', gym: noCable });
    const row = d.exercises['seated-row' as SlotId];
    expect(row.weightText).toBe(prefill({}, row.exercise!).weightText);
  });

  it('a readiness hold still applies: Same as last time never pre-fills more than the held suggestion', () => {
    const light: Record<string, LastWeight> = { 'leg-press': { ...last['leg-press'], weight: 110, sets: [set('leg-press', 1, { weight: 110, reps: 12 })], reps: [12] } };
    const d = build({ fill: 'same', last: light, holdIncrease: true });
    expect(d.holdIncrease).toBe(true);
    expect(d.exercises['leg-press' as SlotId].weightText).toBe(prefill(light, 'leg-press', true).weightText);
    // Not higher than the hold: the same weight stays when it is lower
    const heavy: Record<string, LastWeight> = { 'leg-press': { ...last['leg-press'], weight: 200 } };
    expect(build({ fill: 'same', last: heavy, holdIncrease: true }).exercises['leg-press' as SlotId].weightText).toBe('130');
  });
});

describe.each([
  ['without gymRepeats', false],
  ['with gymRepeats', true],
])('the plan never advances (PM ruling 1), %s', (_mode, gymRepeats) => {
  let db: Db;
  afterEach(() => resetAppConfig());
  beforeEach(() => {
    useAppConfig.setState({ gymRepeats });
    db = createDb('memory');
    let n = 1000;
    setIdSource(() => UUID(++n));
    saveSession(db, session(1, [set('leg-press', 1)]));
    saveSession(db, session(2, SOURCE_SETS));
    saveSession(db, session(3, [set('leg-press', 1), set('chest-press', 1)]));
  });

  it('the repeat takes the current highest sequenceNo and its planWeek; nextSequenceNo is the same before and after', () => {
    expect(nextSequenceNo(db)).toBe(4);
    const d = buildRepeatDraft(db, { clientId: UUID(2), fill: 'next' }, NOW)!;
    expect(d.sequenceNo).toBe(3);
    expect(d.repeat?.sequenceNo).toBe(2);
    // Finish it with a set ticked: a real strength session
    const legPress = d.exercises['leg-press' as SlotId];
    const ticked = { ...d, exercises: { ...d.exercises, ['leg-press']: { ...legPress, sets: toggleSetDone(legPress.sets, 1, NOW) } } };
    const row = saveSession(db, toSessionInput(ticked, NOW + 60_000));
    expect(row.sequenceNo).toBe(3);
    expect(row.planWeek).toBe(sessionById(db, UUID(3))!.planWeek);
    expect(row.planWeek).toBe(weekOf(3).planWeek);
    expect(nextSequenceNo(db)).toBe(4);
  });

  it('the saved repeat names its source (repeatOf) on the row and in its create; sync decides whether it is sent', () => {
    const d = buildRepeatDraft(db, { clientId: UUID(2), fill: 'same' }, NOW)!;
    const input = toSessionInput(d, NOW);
    expect(input.repeatOf).toBe(UUID(2));
    const row = saveSession(db, input);
    expect(row).toMatchObject({ repeatOf: UUID(2), routineId: null, routineName: null });
    const ops = db.all<{ payload: string }>(sql`select payload from outbox where clientId = ${d.clientId}`);
    expect(ops).toHaveLength(1);
    const payload = JSON.parse(ops[0].payload) as Record<string, unknown>;
    expect(payload.repeatOf).toBe(UUID(2));
    // Never a routine session as well (gym-repeats.md §1)
    expect(payload).not.toHaveProperty('routineId');
    expect(payload).not.toHaveProperty('routineName');
  });

  it('a plan session saves no repeat or routine keys, not even null', () => {
    const plan = initDraft(db);
    const legPress = plan.exercises['leg-press' as SlotId];
    const input = toSessionInput({ ...plan, exercises: { ...plan.exercises, ['leg-press']: { ...legPress, sets: toggleSetDone(legPress.sets, 1, NOW) } } }, NOW);
    expect(input).not.toHaveProperty('repeatOf');
    const row = saveSession(db, input);
    expect(row).toMatchObject({ sequenceNo: 4, repeatOf: null, routineId: null, routineName: null });
    const [op] = db.all<{ payload: string }>(sql`select payload from outbox where clientId = ${plan.clientId}`);
    expect(op.payload).not.toMatch(/repeatOf|routineId|routineName/);
    expect(nextSequenceNo(db)).toBe(5);
  });

  it('two repeats in a row each take the plan number; a repeat of a repeat does too', () => {
    for (const src of [UUID(2), UUID(3)]) {
      const d = buildRepeatDraft(db, { clientId: src, fill: 'next' }, NOW)!;
      const legPress = d.exercises['leg-press' as SlotId];
      const row = saveSession(db, toSessionInput({ ...d, exercises: { ...d.exercises, ['leg-press']: { ...legPress, sets: toggleSetDone(legPress.sets, 1, NOW) } } }, NOW));
      expect(row).toMatchObject({ sequenceNo: 3, repeatOf: src });
      expect(nextSequenceNo(db)).toBe(4);
    }
    // A repeat of a repeat still takes the plan's number, not its source's
    const again = db.all<{ clientId: string }>(sql`select clientId from workout_sessions where repeatOf = ${UUID(3)}`)[0].clientId;
    expect(buildRepeatDraft(db, { clientId: again, fill: 'next' }, NOW)!.sequenceNo).toBe(3);
  });

  it('nothing to repeat: a walk (no sets), a session not on this phone, or no plan session counted yet', () => {
    saveSession(db, session(4, [], { clientId: UUID(40), cardio: [{ kind: 'incline_walk', minutes: 20 }] }));
    expect(canRepeat(sessionById(db, UUID(40)))).toBe(false);
    expect(buildRepeatDraft(db, { clientId: UUID(40), fill: 'next' }, NOW)).toBeNull();
    expect(buildRepeatDraft(db, { clientId: UUID(77), fill: 'next' }, NOW)).toBeNull();
    const fresh = createDb('memory');
    // Saved with nothing ticked: it doesn't count, so there is no plan number to reuse
    saveSession(fresh, session(1, [set('leg-press', 1, { done: false, reps: null })]));
    expect(nextSequenceNo(fresh)).toBe(1);
    expect(buildRepeatDraft(fresh, { clientId: UUID(1), fill: 'next' }, NOW)).toBeNull();
  });

  it('initDraft builds the repeat when no session is open, and resumes it (not a new one) on the next mount', () => {
    const d = initDraft(db, { clientId: UUID(2), fill: 'next' });
    expect(d.repeatOf).toBe(UUID(2));
    expect(loadDraft()?.clientId).toBe(d.clientId);
    expect(initDraft(db, { clientId: UUID(2), fill: 'next' }).clientId).toBe(d.clientId);
    expect(initDraft(db).clientId).toBe(d.clientId);
  });

  it('an open plan session wins over a repeat request (it is resumed)', () => {
    const plan = initDraft(db);
    expect(plan.repeatOf).toBeUndefined();
    expect(plan.sequenceNo).toBe(4);
    expect(initDraft(db, { clientId: UUID(2), fill: 'same' }).clientId).toBe(plan.clientId);
  });

  it('a repeat already saved (killed before its draft was cleared) is not resumed', () => {
    const d = initDraft(db, { clientId: UUID(2), fill: 'next' });
    const legPress = d.exercises['leg-press' as SlotId];
    saveSession(db, toSessionInput({ ...d, exercises: { ...d.exercises, ['leg-press']: { ...legPress, sets: toggleSetDone(legPress.sets, 1, NOW) } } }, NOW));
    const next = initDraft(db);
    expect(next.clientId).not.toBe(d.clientId);
    expect(next.repeatOf).toBeUndefined();
    expect(next.sequenceNo).toBe(4);
  });

  it('readiness hold: the repeat is built with it, as a plan session', () => {
    setReadiness({ tier: 'caution', date: '2026-11-29', cleared: false, notes: { disease: false, joint: true } });
    const plan = initDraft(createDb('memory'));
    Storage.removeItemSync(DRAFT_KEY);
    const d = buildRepeatDraft(db, { clientId: UUID(2), fill: 'next' }, NOW)!;
    expect(d.holdIncrease).toBe(plan.holdIncrease);
  });
});

describe('nextSequenceNo with and without gymRepeats (gym-repeats.md §2)', () => {
  let db: Db;
  const both = () => {
    useAppConfig.setState({ gymRepeats: false });
    const off = nextSequenceNo(db);
    useAppConfig.setState({ gymRepeats: true });
    const on = nextSequenceNo(db);
    return { off, on };
  };
  beforeEach(() => {
    db = createDb('memory');
  });
  afterEach(() => resetAppConfig());

  it('phase 1 data (a repeat saved as a plain row with the same number) gives the same answer in both modes', () => {
    expect(both()).toEqual({ off: 1, on: 1 });
    saveSession(db, session(1, [set('leg-press', 1)]));
    saveSession(db, session(2, SOURCE_SETS));
    // A phase 1 repeat of session 1: number 2, no repeatOf
    saveSession(db, session(2, [set('leg-press', 1)], { clientId: UUID(20), localDate: '2026-11-13' }));
    // Not strength sessions: nothing ticked, and a bonus walk
    saveSession(db, session(3, [set('leg-press', 1, { done: false, reps: null })], { clientId: UUID(30) }));
    saveSession(db, session(3, [], { clientId: UUID(31), cardio: [{ kind: 'incline_walk', minutes: 20 }] }));
    expect(both()).toEqual({ off: 3, on: 3 });
  });

  it('with the flag only plan sessions count: an off-plan row numbered above the plan (another device, a bug) never advances it', () => {
    saveSession(db, session(1, [set('leg-press', 1)]));
    saveSession(db, session(2, [set('leg-press', 1)]));
    saveSession(db, session(5, [set('leg-press', 1)], { clientId: UUID(50), repeatOf: UUID(1) }));
    expect(both()).toEqual({ off: 6, on: 3 });
  });

  it('with the flag a repeat built on top takes the highest plan number, and a later plan session advances as usual', () => {
    useAppConfig.setState({ gymRepeats: true });
    let n = 2000;
    setIdSource(() => UUID(++n));
    saveSession(db, session(1, [set('leg-press', 1)]));
    saveSession(db, session(2, SOURCE_SETS));
    saveSession(db, session(4, [set('leg-press', 1)], { clientId: UUID(60), repeatOf: UUID(1) }));
    const d = buildRepeatDraft(db, { clientId: UUID(1), fill: 'next' }, NOW)!;
    expect(d.sequenceNo).toBe(2);
    expect(nextSequenceNo(db)).toBe(3);
    saveSession(db, session(3, [set('leg-press', 1)]));
    expect(nextSequenceNo(db)).toBe(4);
  });

  it('a deleted plan session does not count in either mode', () => {
    saveSession(db, session(1, [set('leg-press', 1)]));
    saveSession(db, session(2, [set('leg-press', 1)]));
    db.run(sql`update workout_sessions set deletedAt = ${'2026-12-01T00:00:00.000Z'} where clientId = ${UUID(2)}`);
    expect(both()).toEqual({ off: 2, on: 2 });
  });
});

describe('an open repeat draft (Move, Today, the widget)', () => {
  const repeat = (seq: number): GymDraft => ({ ...build({ sequenceNo: seq }) });

  it('isOpenDraft: a repeat at the current highest number is open; a plan draft at it is stale', () => {
    expect(isOpenDraft(repeat(3), 4)).toBe(true);
    expect(isOpenDraft({ sequenceNo: 3 }, 4)).toBe(false);
    expect(isOpenDraft({ sequenceNo: 4 }, 4)).toBe(true);
    // The plan moved on past it (another device): no longer open, as a plan draft
    expect(isOpenDraft(repeat(3), 5)).toBe(false);
    expect(isOpenDraft(null, 1)).toBe(false);
  });

  it("the widget's startLinkTarget opens /gym/day on an open repeat draft", () => {
    expect(startLinkTarget(repeat(3), 4)).toBe('/gym/day');
    expect(startLinkTarget({ sequenceNo: 3, repeatOf: UUID(2) }, 4)).toBe('/gym/day');
    // Unchanged for plan drafts
    expect(startLinkTarget({ sequenceNo: 3 }, 3)).toBe('/gym/day');
    expect(startLinkTarget({ sequenceNo: 2 }, 3)).toBeNull();
    expect(startLinkTarget(null, 1)).toBeNull();
  });

  it("a saved repeat doesn't change nextSequenceNo, so after it the link goes nowhere (as after a plan session)", () => {
    const db = createDb('memory');
    saveSession(db, session(1, [set('leg-press', 1)]));
    saveSession(db, session(2, [set('leg-press', 1)]));
    const before = nextSequenceNo(db);
    const d = buildRepeatDraft(db, { clientId: UUID(1), fill: 'next' }, NOW)!;
    saveDraft(d);
    expect(draftOpen(db)).toBe(true);
    expect(startLinkTarget(loadDraft(), nextSequenceNo(db))).toBe('/gym/day');
    const legPress = d.exercises['leg-press' as SlotId];
    saveSession(db, toSessionInput({ ...d, exercises: { ...d.exercises, ['leg-press']: { ...legPress, sets: toggleSetDone(legPress.sets, 1, NOW) } } }, NOW));
    Storage.removeItemSync(DRAFT_KEY);
    expect(nextSequenceNo(db)).toBe(before);
    expect(startLinkTarget(loadDraft(), nextSequenceNo(db))).toBeNull();
  });

  it('a stored repeat draft round-trips (kill and resume); a malformed repeat resumes as a plain draft', () => {
    const d = build();
    expect(upgradeDraft(JSON.parse(JSON.stringify(d)))).toMatchObject({ repeatOf: d.repeatOf, repeat: d.repeat });
    const broken = upgradeDraft({ ...JSON.parse(JSON.stringify(d)), repeat: { ...d.repeat, fill: 'heavier' } })!;
    expect(broken.repeatOf).toBeUndefined();
    expect(broken.repeat).toBeUndefined();
    const orphan = upgradeDraft({ ...JSON.parse(JSON.stringify(d)), repeatOf: undefined })!;
    expect(orphan.repeat).toBeUndefined();
  });

  it("requiredSetLeft: a repeat with more working sets than the plan week keeps the slot current until its last set (QA M13)", () => {
    const d = build();
    const slot = 'leg-press' as SlotId;
    const week = setsFor({ planWeek: weekOf(d.sequenceNo).planWeek, exercise: slot, lighterWeek: false }).requiredSets;
    // The precondition that tells slotSets from setsFor: the repeat asks for more than the week does
    expect(slotSets(d, slot).requiredSets).toBe(3);
    expect(week).toBeLessThan(3);
    const tick = (draft: GymDraft, n: number): GymDraft => {
      const row = draft.exercises[slot];
      // Warm-ups and the first n working sets done
      const sets = row.sets.map((x) => ({ ...x, done: x.warmup || x.setIndex <= n }));
      return { ...draft, exercises: { ...draft.exercises, [slot]: { ...row, sets } } };
    };
    for (let n = 0; n < 3; n++) expect([n, requiredSetLeft(tick(d, n), slot)]).toEqual([n, true]);
    expect(requiredSetLeft(tick(d, 3), slot)).toBe(false);
  });

  describe('changeGym on a repeat (before the first set)', () => {
    const otherGym = { clientId: 'g-other', equipment: PRESETS['big-box'] } as unknown as GymRow;
    // That gym's own last-used picks differ from the repeat's (and name every slot)
    const lastUsedThere = Object.fromEntries(SLOTS.map((x) => [x, x])) as Record<SlotId, string | null>;

    it('keeps a slot the repeated session skipped out of the session (QA M9)', () => {
      const d = build();
      expect(d.exercises['lat-pulldown' as SlotId].skippedForSession).toBe(true);
      const moved = changeGym(d, { gym: otherGym, lastUsed: lastUsedThere, last: {} });
      expect(moved.gymClientId).toBe('g-other');
      for (const slot of ['lat-pulldown', 'seated-leg-curl', 'shoulder-press'] as SlotId[]) {
        expect([slot, moved.exercises[slot]]).toEqual([slot, expect.objectContaining({ exercise: null, sets: [], skippedForSession: true })]);
      }
    });

    it("keeps the repeated session's pick where the new gym can do it, not that gym's last-used (QA M14)", () => {
      const d = build();
      const moved = changeGym(d, { gym: otherGym, lastUsed: lastUsedThere, last: {} });
      // The repeat did the dumbbell bench and the cable row; the gym's last-used says the machines
      expect(moved.exercises['chest-press' as SlotId].exercise).toBe('db-bench');
      expect(moved.exercises['seated-row' as SlotId].exercise).toBe('cable-row');
      expect(moved.exercises['leg-press' as SlotId].exercise).toBe('leg-press');
      // And the repeat's set counts stay
      expect(working(moved, 'chest-press')).toBe(2);
    });
  });

  it("requiredSetLeft follows the repeat's own counts", () => {
    const d = build();
    const row = d.exercises['seated-row' as SlotId];
    // warm-up and the one working set
    const done = { ...d, exercises: { ...d.exercises, ['seated-row']: { ...row, sets: row.sets.map((s) => ({ ...s, done: true })) } } };
    expect(requiredSetLeft(d, 'seated-row' as SlotId)).toBe(true);
    expect(requiredSetLeft(done, 'seated-row' as SlotId)).toBe(false);
  });
});

describe('the header and the route', () => {
  it('"Repeat · Session {n} · {date}" from the repeated session; none for a plan draft', () => {
    expect(repeatHeader(build())).toBe('Repeat of Dec 1');
    expect(repeatHeader({})).toBeNull();
  });

  it('above 1.1× text the header drops the date ("Repeat · Session {n}"); at 1.1× and below it keeps it', () => {
    const d = build();
    expect(repeatHeader(d, 1)).toBe('Repeat of Dec 1');
    expect(repeatHeader(d, 1.1)).toBe('Repeat of Dec 1');
    expect(repeatHeader(d, 1.11)).toBe('Repeat');
    expect(repeatHeader(d, 2)).toBe('Repeat');
  });

  /**
   * One line on the 360 dp cover (measured style, task REPEAT device pass at 6bfde990): the title's box
   * is 272 dp (360 − 16 left − 8 right − 8 gap − the 56 dp stop-signs button). "Repeat ·
   * Dec 2" measured about 220 dp at 1× (Title, 18 sp): 8.5 dp a character. The title's text grows at
   * most 1.6× (maxFontSizeMultiplier).
   */
  it('one line on the cover: at 1× with the date, and at 2× "Session 12" is not cut', () => {
    const BOX_DP = 360 - 16 - 8 - 8 - 56;
    const DP_PER_CHAR = 220 / 'Repeat of Dec 2'.length;
    const width = (text: string, fontScale: number) => text.length * DP_PER_CHAR * Math.min(fontScale, 1.6);
    const longest = build({ source: { ...SOURCE, sequenceNo: 12, localDate: '2026-12-12' } });
    const at1 = repeatHeader(longest, 1)!;
    expect(at1).toBe('Repeat of Dec 12');
    expect(width(at1, 1)).toBeLessThanOrEqual(BOX_DP);
    const at2 = repeatHeader(longest, 2)!;
    expect(at2).toBe('Repeat');
    expect(width(at2, 2)).toBeLessThanOrEqual(BOX_DP);
  });

  it('the gym day link carries the session and the fill; anything else reads as Suggest next', () => {
    expect(repeatHref(UUID(2), 'same')).toBe(`/gym/day?repeat=${UUID(2)}&fill=same`);
    expect(repeatRequestOf({ repeat: UUID(2), fill: 'same' })).toEqual({ clientId: UUID(2), fill: 'same' });
    expect(repeatRequestOf({ repeat: UUID(2), fill: 'x' })).toEqual({ clientId: UUID(2), fill: 'next' });
    expect(repeatRequestOf({ repeat: UUID(2) })).toEqual({ clientId: UUID(2), fill: 'next' });
    expect(repeatRequestOf({})).toBeNull();
  });
});

it('lastWeights is unaffected by a stored draft (sanity: the hint source is the db only)', () => {
  const db = createDb('memory');
  saveSession(db, session(1, [set('leg-press', 1, { weight: 90 })]));
  saveDraft(build());
  expect(lastWeights(db)['leg-press'].weight).toBe(90);
});

describe('a saved repeat\'s title (gym-repeats.md, phase 2)', () => {
  let db: Db;
  beforeEach(() => {
    db = createDb('memory');
    saveSession(db, session(7, SOURCE_SETS, { localDate: '2026-12-01' }));
    saveSession(db, session(9, [set('leg-press', 1)]));
  });

  it('from its source when on this phone: "Repeat of Dec 1"', () => {
    const row = saveSession(db, session(9, [set('leg-press', 1)], { clientId: UUID(90), localDate: '2026-12-02', repeatOf: UUID(7) }));
    const src = repeatSourceOf(db, row);
    expect(src).toEqual({ sequenceNo: 7, localDate: '2026-12-01' });
    expect(savedRepeatTitle(row, src)).toBe('Repeat of Dec 1');
    // Recent workouts name it too (sessionTitle, QA 1 on #750): its source's day, then its own
    expect(recentRow(row, src)).toBe('Repeat of Dec 1 · Dec 2 · 50 min · 1 set');
  });

  it('a source not on this phone, or deleted: just "Repeat", never its own number (gym-repeats.md §3)', () => {
    const row = saveSession(db, session(9, [set('leg-press', 1)], { clientId: UUID(91), localDate: '2026-12-02', repeatOf: UUID(77) }));
    expect(repeatSourceOf(db, row)).toBeNull();
    expect(savedRepeatTitle(row, null)).toBe('Repeat');
    expect(recentRow(row, null)).toBe('Repeat · Dec 2 · 50 min · 1 set');
    const again = saveSession(db, session(9, [set('leg-press', 1)], { clientId: UUID(92), repeatOf: UUID(7) }));
    db.run(sql`update workout_sessions set deletedAt = ${'2026-12-02T00:00:00.000Z'} where clientId = ${UUID(7)}`);
    expect(repeatSourceOf(db, again)).toBeNull();
  });

  it('a plan session and a routine session have no repeat title (their usual rows)', () => {
    const plan = sessionById(db, UUID(9))!;
    expect(repeatSourceOf(db, plan)).toBeNull();
    expect(savedRepeatTitle(plan, null)).toBeNull();
    expect(recentRow(plan)).toMatch(/^Full body · Week 3 · /);
    const routine = { ...plan, routineId: UUID(300), routineName: 'Legs' };
    expect(savedRepeatTitle(routine, null)).toBeNull();
    // A routine is named by its saved name (sessionTitle)
    expect(recentRow(routine)).toMatch(/^Legs · /);
  });
});

describe('Do this again and the lift library switch (QA 1 on #790)', () => {
  let db: Db;
  afterEach(() => resetAppConfig());
  beforeEach(() => {
    db = createDb('memory');
    let n = 2000;
    setIdSource(() => UUID(++n));
    saveSession(db, session(1, [set('leg-press', 1)]));
    // Session 2 with an added lift done
    saveSession(db, session(2, [...SOURCE_SETS, set('db-row', 1), set('db-row', 2)], { slots: [{ exerciseId: 'db-row', added: true, outcome: 'done', order: 1 }] }));
  });

  it('brings the added lift back while the server takes added lifts', () => {
    useAppConfig.setState({ liftLibrary: true });
    expect(buildRepeatDraft(db, { clientId: UUID(2), fill: 'next' }, NOW)!.added?.map((a) => a.id)).toEqual(['db-row']);
  });

  it('brings no added or kept lift without it (`slots` never reach a server without them)', () => {
    useAppConfig.setState({ liftLibrary: false });
    expect(buildRepeatDraft(db, { clientId: UUID(2), fill: 'next' }, NOW)!.added).toBeUndefined();
  });

  it('a session of added lifts only can be repeated, with the switch on only', () => {
    saveSession(db, session(3, [set('db-row', 1), set('db-row', 2)], { slots: [{ exerciseId: 'db-row', added: true, outcome: 'done', order: 1 }] }));
    const row = sessionById(db, UUID(3));
    useAppConfig.setState({ liftLibrary: true });
    expect(canRepeat(row)).toBe(true);
    expect(buildRepeatDraft(db, { clientId: UUID(3), fill: 'next' }, NOW)!.added?.map((a) => a.id)).toEqual(['db-row']);
    useAppConfig.setState({ liftLibrary: false });
    expect(canRepeat(row)).toBe(false);
    // Warm-ups alone never count
    saveSession(db, session(4, [set('db-row', 0, { warmup: true })]));
    useAppConfig.setState({ liftLibrary: true });
    expect(canRepeat(sessionById(db, UUID(4)))).toBe(false);
    // Nor an added lift's sets that weren't done (QA 1 on #791)
    saveSession(db, session(5, [set('db-row', 1, { done: false, reps: null })]));
    expect(canRepeat(sessionById(db, UUID(5)))).toBe(false);
  });
});
