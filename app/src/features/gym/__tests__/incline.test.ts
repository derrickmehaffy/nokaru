/**
 * I2: the bonus incline walk's rules glue (brief §3.5, spec §9.1, plan open questions 1, 2, 7).
 * Every progression rule is @nokaru/shared's inclineStep (with its treadmill cap); the app only
 * assembles the inputs from local data and keeps the device-only feedback.
 */
import { eq } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import { setClock } from '@/data/clock';
import { inclineCap, inclineStep, PRESETS, type InclineState } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { outbox } from '@/data/schema';
import { ENTITY_FIELDS, ENTITY_PATHS } from '@/data/sync';
import type { EquipmentProfileValue } from '@/features/gyms/schema';
import { clearGymAccountState } from '../accountState';
import { copy, fmt } from '../copy';
import { lastWeights, nextSequenceNo, saveSession } from '../data';
import { clearDraft, createDraft, saveDraft } from '../draft';
import type { SlotId } from '../library';
import { createGym } from '@/features/gyms/data';
import { lastUsedBySlot } from '../lastUsed';
import {
  answerPain,
  atThisGym,
  bonusWalkOffered,
  createWalkDraft,
  INCLINE_START,
  inclineInputs,
  loadWalk,
  loggedWalks,
  walkGymNow,
  pendingPainAsk,
  planWalk,
  saveWalk,
  saveWalkDraft,
  walkBlocks,
  walkPosition,
  WALK_KEY,
  type WalkDraft,
} from '../incline';
import { inclineFeedback } from '../inclineSchema';
import { localToday } from '../readiness';
import { workoutSessions, type WorkoutSet } from '../schema';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const T0 = Date.parse('2026-12-15T17:00:00.000Z');
const MIN = 60_000;
const BIG_BOX = PRESETS['big-box'] as EquipmentProfileValue;
const BODYWEIGHT = PRESETS.bodyweight as EquipmentProfileValue;
const TREADMILL_6: EquipmentProfileValue = { dumbbells: { maxLb: 50 }, treadmill: { maxInclinePct: 6 } };
const uuid = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let db: Db;

beforeEach(() => {
  db = createDb('memory');
  Storage.removeItemSync(WALK_KEY);
  clearDraft();
  setClock(() => T0);
});
afterEach(() => setClock(null));

/** A device-local date `days` after T0's. */
const dayOf = (days: number) => localToday(T0 + days * 86_400_000);

const workingSet: WorkoutSet = { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };

/** `count` strength sessions, so the next one is session count + 1. */
function strength(count: number) {
  for (let i = 1; i <= count; i++) {
    saveSession(db, {
      clientId: `b0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      localDate: '2026-11-20',
      startedAt: new Date(T0 - (40 - i) * 86_400_000).toISOString(),
      endedAt: new Date(T0 - (40 - i) * 86_400_000 + 50 * MIN).toISOString(),
      sequenceNo: i,
      sets: [workingSet],
      cardio: [],
    });
  }
}

/** A walk planned at `equipment`, run to the end (or for `walkedMin`), then saved with `rating`. */
function doWalk(n: number, equipment: EquipmentProfileValue, rating: Parameters<typeof saveWalk>[1]['rating'], at = T0 + n * 86_400_000) {
  const sequenceNo = nextSequenceNo(db);
  const plan = planWalk(db, { sequenceNo, equipment, now: at });
  const draft = createWalkDraft({ clientId: uuid(n), sequenceNo, gymClientId: null, plan, now: at });
  const end = at + draft.blocks.reduce((a, b) => a + b.minutes, 0) * MIN;
  return { draft, plan, row: saveWalk(db, { draft, rating, now: end })! };
}

const feedbackRows = () => db.select().from(inclineFeedback).all();

describe('the offer', () => {
  it('before week 5 the bonus walk isn\'t offered', () => {
    expect(bonusWalkOffered(1)).toBe(false);
    expect(bonusWalkOffered(4)).toBe(false);
    expect(bonusWalkOffered(5)).toBe(true);
    expect(bonusWalkOffered(12)).toBe(true);
  });
});

describe('inputs and state', () => {
  it('the first walk ever holds at 25 min and 4 %', () => {
    strength(12);
    expect(INCLINE_START).toEqual({ durationMin: 25, peakInclinePct: 4, lastChange: null });
    const inputs = inclineInputs(db, { planWeek: 5 });
    expect(inputs).toEqual({
      state: INCLINE_START,
      lastSession: null,
      planWeek: 5,
      today: localToday(T0),
      lastChangeDate: null,
      firstWalkDate: null,
      walksLogged: 0,
    });
    const plan = planWalk(db, { sequenceNo: 13, equipment: BIG_BOX });
    expect(plan.step).toMatchObject({ action: 'hold', durationMin: 25, peakInclinePct: 4 });
    expect(plan.at).toMatchObject({ kind: 'walk', durationMin: 25, inclinePct: 4, capped: false });
  });

  it('state comes from the last feedback row; without one, from the last incline_walk block with lastChange null', () => {
    strength(12);
    // Another device's walk: only its synced block is here.
    saveSession(db, {
      clientId: uuid(90),
      localDate: '2026-12-10',
      startedAt: '2026-12-10T17:00:00.000Z',
      endedAt: '2026-12-10T17:35:00.000Z',
      sequenceNo: 13,
      sets: [],
      cardio: [{ kind: 'incline_walk', minutes: 35, inclinePct: 5, speed: 3.1 }],
    });
    expect(inclineInputs(db, { planWeek: 5 }).state).toEqual({ durationMin: 35, peakInclinePct: 5, lastChange: null });
    // A walk on this device has a feedback row: it wins over any block.
    db.insert(inclineFeedback)
      .values({
        sessionClientId: uuid(91),
        planWeek: 5,
        action: 'progress',
        durationMin: 30,
        peakInclinePct: 6,
        lastChange: 'incline',
        rating: 'easy',
        painOverADay: false,
        recordedAt: '2026-12-11T17:40:00.000Z',
        localDate: '2026-12-11',
      })
      .run();
    expect(inclineInputs(db, { planWeek: 6 })).toEqual({
      state: { durationMin: 30, peakInclinePct: 6, lastChange: 'incline' },
      lastSession: { rating: 'easy', painOverADay: false },
      planWeek: 6,
      today: localToday(T0),
      lastChangeDate: '2026-12-11',
      firstWalkDate: '2026-12-10',
      walksLogged: 1,
    });
  });

  it('one step up per 7 days (shared #77): a progress 3 days ago holds; 7 days later it may change', () => {
    strength(12);
    db.insert(inclineFeedback)
      .values({ sessionClientId: uuid(1), planWeek: 5, action: 'hold', durationMin: 25, peakInclinePct: 4, lastChange: null, rating: 'easy', painOverADay: false, recordedAt: '2026-12-08T17:30:00.000Z', localDate: dayOf(-7) })
      .run();
    // No change yet: this walk may step up.
    expect(planWalk(db, { sequenceNo: 13, equipment: BIG_BOX }).step).toMatchObject({ action: 'progress', durationMin: 30, peakInclinePct: 4, lastChange: 'duration' });
    db.insert(inclineFeedback)
      .values({ sessionClientId: uuid(2), planWeek: 5, action: 'progress', durationMin: 30, peakInclinePct: 4, lastChange: 'duration', rating: 'easy', painOverADay: false, recordedAt: new Date(T0 - 3 * 86_400_000).toISOString(), localDate: dayOf(-3) })
      .run();
    expect(inclineInputs(db, { planWeek: 5 }).lastChangeDate).toBe(dayOf(-3));
    expect(planWalk(db, { sequenceNo: 13, equipment: BIG_BOX }).step).toMatchObject({ action: 'hold', durationMin: 30, peakInclinePct: 4 });
    // Calendar days, not plan weeks: 6 days after the change still holds, 7 days steps up, in the same plan week.
    expect(planWalk(db, { sequenceNo: 13, equipment: BIG_BOX, now: T0 + 3 * 86_400_000 }).step).toMatchObject({ action: 'hold' });
    expect(planWalk(db, { sequenceNo: 13, equipment: BIG_BOX, now: T0 + 4 * 86_400_000 }).step).toMatchObject({ action: 'progress', durationMin: 30, peakInclinePct: 5, lastChange: 'incline' });
  });
});

describe('the walks-only unlock (shared #77: 28 days and 6 walks)', () => {
  /** A saved walk session on `day` (days after T0), without strength sessions. */
  const walkOn = (n: number, day: number) =>
    saveSession(db, {
      clientId: uuid(100 + n),
      localDate: dayOf(day),
      startedAt: new Date(T0 + day * 86_400_000).toISOString(),
      endedAt: new Date(T0 + day * 86_400_000 + 25 * MIN).toISOString(),
      sequenceNo: 1,
      sets: [],
      cardio: [{ kind: 'incline_walk', minutes: 25, inclinePct: 4, speed: 3 }],
    });

  it('only saved walk sessions count: their number and the first one\'s date', () => {
    strength(2);
    walkOn(1, -30);
    walkOn(2, -20);
    expect(loggedWalks(db)).toEqual({ count: 2, firstDate: dayOf(-30) });
  });

  it('6 walks over 28 days unlock the walk at plan week 1; 5 walks, or 27 days, do not', () => {
    for (let n = 1; n <= 5; n++) walkOn(n, -28 + (n - 1) * 5);
    expect(bonusWalkOffered(1, db)).toBe(false); // 5 walks
    walkOn(6, -2);
    expect(bonusWalkOffered(1, db)).toBe(true); // 6 walks, 28 days
    expect(bonusWalkOffered(1, db, T0 - 86_400_000)).toBe(false); // 27 days
    expect(planWalk(db, { sequenceNo: 1, equipment: BIG_BOX }).step.action).not.toBe('locked');
    expect(bonusWalkOffered(1)).toBe(false); // without the database, plan week only
  });
});

describe('the treadmill', () => {
  it('a treadmill-less session doesn\'t move the incline state', () => {
    strength(12);
    doWalk(1, BIG_BOX, 'easy');
    const before = inclineInputs(db, { planWeek: 5 });
    const { plan } = doWalk(2, BODYWEIGHT, null);
    expect(plan.at).toEqual({ kind: 'unavailable' });
    // The finisher counts as a logged walk (the walks-only unlock), but the incline state,
    // the last session and the last change don't move.
    const after = inclineInputs(db, { planWeek: 5 });
    expect(after).toEqual({ ...before, walksLogged: before.walksLogged! + 1 });
    expect(feedbackRows()).toHaveLength(1);
  });

  it('no incline_walk block is saved at a gym without a treadmill; the finisher is offered with cardio.incline.unavailable', () => {
    strength(12);
    expect(atThisGym(inclineStep({ state: INCLINE_START, lastSession: null, planWeek: 5, changedThisWeek: false, cap: null }), null)).toEqual({
      kind: 'unavailable',
    });
    const { row, draft } = doWalk(1, BODYWEIGHT, null);
    expect(draft.kind).toBe('finisher');
    expect(row.cardio).toEqual([{ kind: 'finisher', minutes: 10, inclinePct: null, speed: null }]);
    expect(row.cardio.some((c) => c.kind === 'incline_walk')).toBe(false);
    expect(copy['cardio.incline.unavailable']).toBe('No treadmill here. Do the finisher instead; your walk picks up next time.');
  });

  it('next time at a treadmill it picks up where it left off', () => {
    strength(12);
    doWalk(1, BIG_BOX, 'easy'); // week 5: hold at 25 / 4
    strength(15); // into week 6
    const atTreadmill = planWalk(db, { sequenceNo: 16, equipment: BIG_BOX });
    doWalk(2, BODYWEIGHT, null); // a hotel without one in between
    expect(planWalk(db, { sequenceNo: 16, equipment: BIG_BOX })).toEqual(atTreadmill);
    expect(atTreadmill.step).toMatchObject({ action: 'progress', durationMin: 30, peakInclinePct: 4 });
  });

  it('a treadmill capped at 6 % shows cardio.incline.capped and walks at 6 %', () => {
    const state: InclineState = { durationMin: 35, peakInclinePct: 7, lastChange: 'incline' };
    const cap = inclineCap(TREADMILL_6);
    expect(cap).toBe(6);
    const step = inclineStep({ state, lastSession: null, planWeek: 8, changedThisWeek: false, cap });
    const at = atThisGym(step, cap);
    expect(at).toEqual({ kind: 'walk', durationMin: 35, inclinePct: 6, capped: true, next: state });
    expect(fmt('cardio.incline.capped', { n: 6 })).toBe('This treadmill tops out at 6 %. Same time, 6 % today.');
    // The blocks never go above what this treadmill does.
    expect(Math.max(...walkBlocks(35, 6).map((b) => b.inclinePct ?? 0))).toBe(6);
    // Below the cap, nothing is capped.
    expect(atThisGym({ action: 'hold', durationMin: 25, peakInclinePct: 4, lastChange: null }, 8)).toMatchObject({ capped: false, inclinePct: 4 });
  });

  it('at the cap, an incline step becomes +5 min, or a hold at 45 min (B5)', () => {
    strength(18);
    const row = (state: InclineState, n: number) =>
      db
        .insert(inclineFeedback)
        .values({ sessionClientId: uuid(n), planWeek: 6, action: 'progress', ...state, rating: 'moderate', painOverADay: false, recordedAt: `2026-12-0${n}T17:00:00.000Z`, localDate: dayOf(-14) })
        .run();
    row({ durationMin: 35, peakInclinePct: 6, lastChange: 'duration' }, 1);
    const next = planWalk(db, { sequenceNo: 19, equipment: TREADMILL_6 });
    expect(next.step).toMatchObject({ action: 'progress', durationMin: 40, peakInclinePct: 6, lastChange: 'duration' });
    expect(next.at).toMatchObject({ kind: 'walk', durationMin: 40, inclinePct: 6, capped: false });
    row({ durationMin: 45, peakInclinePct: 6, lastChange: 'duration' }, 2);
    expect(planWalk(db, { sequenceNo: 19, equipment: TREADMILL_6 }).step).toMatchObject({ action: 'maxed', durationMin: 45, peakInclinePct: 6 });
    // At a full treadmill the same state still has incline to climb.
    expect(planWalk(db, { sequenceNo: 19, equipment: BIG_BOX }).step).toMatchObject({ action: 'progress', durationMin: 45, peakInclinePct: 7, lastChange: 'incline' });
  });
});

describe('feedback', () => {
  it('rating chips Easy, Moderate, Hard and Very hard store a device-only feedback row', () => {
    expect(copy['cardio.rate.options'].split(' · ')).toEqual(['Easy', 'Moderate', 'Hard', 'Very hard']);
    strength(12);
    for (const [n, rating] of [[1, 'easy'], [2, 'moderate'], [3, 'hard'], [4, 'veryHard']] as const) {
      const { draft } = doWalk(n, BIG_BOX, rating);
      const row = db.select().from(inclineFeedback).where(eq(inclineFeedback.sessionClientId, draft.clientId)).get();
      expect(row).toMatchObject({ rating, planWeek: 5, painOverADay: null });
    }
    expect(feedbackRows()).toHaveLength(4);
  });

  it('the pain question at the next walk updates the previous row before the step', () => {
    strength(12);
    const { draft } = doWalk(1, BIG_BOX, 'easy');
    strength(15);
    expect(pendingPainAsk(db)?.sessionClientId).toBe(draft.clientId);
    // Unanswered, an easy walk would progress.
    expect(planWalk(db, { sequenceNo: 16, equipment: BIG_BOX }).step.action).toBe('progress');
    answerPain(db, draft.clientId, true);
    expect(pendingPainAsk(db)).toBeNull();
    expect(feedbackRows()[0].painOverADay).toBe(true);
    expect(inclineInputs(db, { planWeek: 6 }).lastSession).toEqual({ rating: 'easy', painOverADay: true });
    expect(planWalk(db, { sequenceNo: 16, equipment: BIG_BOX }).step).toMatchObject({ action: 'repeat', durationMin: 25, peakInclinePct: 4 });
    answerPain(db, draft.clientId, false);
    expect(planWalk(db, { sequenceNo: 16, equipment: BIG_BOX }).step.action).toBe('progress');
    expect(copy['cardio.pain.ask']).toBe('Did anything hurt for more than a day after your last walk?');
  });

  it('an unanswered walk from today asks nothing yet and counts as no last session (a hold)', () => {
    strength(12);
    const { draft } = doWalk(1, BIG_BOX, 'easy');
    const walkedDay = new Date(T0 + 86_400_000 + 25 * MIN);
    const sameDay = new Date(walkedDay.getFullYear(), walkedDay.getMonth(), walkedDay.getDate(), 23, 0).getTime();
    expect(pendingPainAsk(db, sameDay)).toBeNull();
    expect(inclineInputs(db, { planWeek: 5, now: sameDay }).lastSession).toBeNull();
    const nextDay = sameDay + 2 * 3_600_000;
    expect(pendingPainAsk(db, nextDay)?.sessionClientId).toBe(draft.clientId);
    expect(inclineInputs(db, { planWeek: 5, now: nextDay }).lastSession).toEqual({ rating: 'easy', painOverADay: false });
  });

  it('a locked step (before week 5) never saves a feedback row', () => {
    strength(6);
    const plan = planWalk(db, { sequenceNo: 7, equipment: BIG_BOX });
    expect(plan.step.action).toBe('locked');
    const d = createWalkDraft({ clientId: uuid(1), sequenceNo: 7, gymClientId: null, plan, now: T0 });
    saveWalk(db, { draft: d, rating: 'easy', now: T0 + 25 * MIN });
    expect(feedbackRows()).toEqual([]);
  });

  it('a hard walk right after a step up steps back (shared #77: safety first, however recent the change)', () => {
    strength(12);
    db.insert(inclineFeedback)
      .values({ sessionClientId: uuid(1), planWeek: 5, action: 'progress', durationMin: 30, peakInclinePct: 4, lastChange: 'duration', rating: 'hard', painOverADay: false, recordedAt: new Date(T0 - 2 * 86_400_000).toISOString(), localDate: dayOf(-2) })
      .run();
    expect(planWalk(db, { sequenceNo: 13, equipment: BIG_BOX }).step).toMatchObject({ action: 'stepBack', durationMin: 25, peakInclinePct: 4 });
  });

  it('pain over a day right after a step up steps back too', () => {
    strength(12);
    db.insert(inclineFeedback)
      .values({ sessionClientId: uuid(1), planWeek: 5, action: 'progress', durationMin: 30, peakInclinePct: 5, lastChange: 'incline', rating: 'easy', painOverADay: true, recordedAt: new Date(T0 - 2 * 86_400_000).toISOString(), localDate: dayOf(-2) })
      .run();
    expect(planWalk(db, { sequenceNo: 13, equipment: BIG_BOX }).step).toMatchObject({ action: 'stepBack', durationMin: 30, peakInclinePct: 4 });
  });

  it('a step back stores its local date, so the next step up waits 7 days from it', () => {
    strength(12);
    db.insert(inclineFeedback)
      .values({ sessionClientId: uuid(1), planWeek: 5, action: 'progress', durationMin: 30, peakInclinePct: 4, lastChange: 'duration', rating: 'hard', painOverADay: false, recordedAt: new Date(T0 - 10 * 86_400_000).toISOString(), localDate: dayOf(-10) })
      .run();
    const { row } = doWalk(2, BIG_BOX, 'easy');
    const saved = feedbackRows().find((r) => r.sessionClientId === row.clientId)!;
    expect(saved).toMatchObject({ action: 'stepBack', localDate: localToday(T0 + 2 * 86_400_000 + 25 * MIN) });
    expect(inclineInputs(db, { planWeek: 5, now: T0 + 5 * 86_400_000 }).lastChangeDate).toBe(saved.localDate);
  });

  it('an unrated walk asks nothing and holds next time', () => {
    strength(12);
    doWalk(1, BIG_BOX, null);
    expect(pendingPainAsk(db)).toBeNull();
    expect(inclineInputs(db, { planWeek: 6 }).lastSession).toBeNull();
  });

  it('incline_feedback is never synced: not in ENTITY_PATHS and no outbox op', () => {
    expect(Object.keys(ENTITY_PATHS)).not.toContain('incline_feedback');
    expect(Object.keys(ENTITY_FIELDS)).not.toContain('incline_feedback');
    strength(12);
    db.delete(outbox).run();
    const { draft } = doWalk(1, BIG_BOX, 'easy');
    answerPain(db, draft.clientId, false);
    const ops = db.select().from(outbox).all();
    expect(ops.map((o) => [o.entity, o.clientId, o.op])).toEqual([['workout_sessions', draft.clientId, 'create']]);
    expect(JSON.stringify(ops[0].payload)).not.toMatch(/rating|pain|easy/i);
  });

  it('account and server wipes clear the walk in progress', () => {
    strength(12);
    const plan = planWalk(db, { sequenceNo: 13, equipment: BIG_BOX });
    saveWalkDraft(createWalkDraft({ clientId: uuid(1), sequenceNo: 13, gymClientId: null, plan, now: T0 }));
    expect(loadWalk()).not.toBeNull();
    clearGymAccountState();
    expect(Storage.getItemSync(WALK_KEY)).toBeNull();
  });
});

describe('QA #78: too-short walks and the walk\'s gym', () => {
  it('a walk under 5 minutes walked (End early at 0:00) saves nothing and isn\'t a logged walk', () => {
    strength(12);
    const plan = planWalk(db, { sequenceNo: 13, equipment: BODYWEIGHT });
    const d = createWalkDraft({ clientId: uuid(1), sequenceNo: 13, gymClientId: null, plan, now: T0 });
    expect(saveWalk(db, { draft: d, rating: null, now: T0 })).toBeNull();
    expect(saveWalk(db, { draft: d, rating: null, now: T0 + 4 * MIN })).toBeNull();
    expect(db.select().from(workoutSessions).where(eq(workoutSessions.clientId, uuid(1))).all()).toHaveLength(0);
    expect(loggedWalks(db).count).toBe(0);
    // 5 minutes is enough.
    expect(saveWalk(db, { draft: d, rating: null, now: T0 + 5 * MIN })).not.toBeNull();
    expect(loggedWalks(db).count).toBe(1);
  });

  it('a synced 0-minute finisher from another device doesn\'t count as a logged walk', () => {
    saveSession(db, {
      clientId: uuid(50),
      localDate: dayOf(-1),
      startedAt: new Date(T0 - 86_400_000).toISOString(),
      endedAt: new Date(T0 - 86_400_000).toISOString(),
      sequenceNo: 1,
      sets: [],
      cardio: [{ kind: 'finisher', minutes: 0, inclinePct: null, speed: null }],
    });
    expect(loggedWalks(db).count).toBe(0);
  });

  it('walkGymNow: an open session\'s gym and frozen equipment win over the default gym', () => {
    strength(12);
    const treadmillGym = createGym(db, { name: 'CX big-box', preset: 'big-box' });
    createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
    // No session open: the default gym (no treadmill).
    expect(walkGymNow(db, T0).equipment).toEqual(PRESETS.bodyweight);
    saveDraft(createDraft({ clientId: uuid(60), sequenceNo: 13, localDate: dayOf(0), now: T0, gym: treadmillGym, lastUsed: {} as Record<SlotId, string | null>, last: {} }));
    const at = walkGymNow(db, T0);
    expect(at.gymClientId).toBe(treadmillGym.clientId);
    expect(inclineCap(at.equipment)).not.toBeNull();
    expect(planWalk(db, { sequenceNo: 13, equipment: at.equipment }).at.kind).toBe('walk');
  });
});

describe('the saved session', () => {
  it('a bonus walk saves a cardio-only session that doesn\'t advance sequenceNo', () => {
    strength(12);
    expect(nextSequenceNo(db)).toBe(13);
    const { row } = doWalk(1, BIG_BOX, 'easy');
    expect(row).toMatchObject({ sequenceNo: 13, planWeek: 5, sets: [] });
    expect(row.cardio).toEqual([{ kind: 'incline_walk', minutes: 25, inclinePct: 4, speed: 3.1 }]);
    expect(nextSequenceNo(db)).toBe(13);
    // Saving the same walk again (a kill after the save) keeps one session and one row.
    const again = saveWalk(db, { draft: loadWalkFromRow(row.clientId), rating: 'easy', now: T0 + 30 * MIN })!;
    expect(again.clientId).toBe(row.clientId);
    expect(db.select().from(workoutSessions).where(eq(workoutSessions.clientId, row.clientId)).all()).toHaveLength(1);
    expect(feedbackRows()).toHaveLength(1);
  });

  it('ended early, it saves the minutes walked (skipped and paused time not counted)', () => {
    strength(12);
    const plan = planWalk(db, { sequenceNo: 13, equipment: BIG_BOX });
    let d: WalkDraft = createWalkDraft({ clientId: uuid(1), sequenceNo: 13, gymClientId: null, plan, now: T0 });
    // 3 min walked, 2 min paused, the rest of the warm-up skipped, 4 more walked.
    d = { ...d, timer: { ...d.timer, pausedAt: T0 + 3 * MIN } };
    d = { ...d, timer: { ...d.timer, pausedAt: null, pausedMs: 2 * MIN } };
    d = { ...d, timer: { ...d.timer, skippedMs: 2 * MIN } };
    const at = T0 + 9 * MIN;
    expect(walkPosition(d, at)).toMatchObject({ walkedMs: 7 * MIN, positionMs: 9 * MIN, blockIndex: 1, done: false });
    const row = saveWalk(db, { draft: d, rating: 'moderate', now: at })!;
    expect(row.cardio[0]).toMatchObject({ kind: 'incline_walk', minutes: 7 });
  });
});

describe('walks and the lookbacks', () => {
  it('30 walks after a strength session don\'t push it out of lastWeights or lastUsedBySlot; lastUsedAt still counts walks', () => {
    strength(12);
    for (let n = 1; n <= 31; n++) {
      saveSession(db, {
        clientId: uuid(100 + n),
        localDate: '2026-12-15',
        startedAt: new Date(T0 + n * MIN).toISOString(),
        endedAt: new Date(T0 + n * MIN + 25 * MIN).toISOString(),
        sequenceNo: 13,
        sets: [],
        cardio: [{ kind: 'incline_walk', minutes: 25, inclinePct: 4, speed: 3.1 }],
      });
    }
    expect(lastWeights(db)['leg-press']).toMatchObject({ weight: 90, sequenceNo: 12 });
    expect(lastWeights(db, { gym: null })['leg-press'].here).toMatchObject({ weight: 90 });
    expect(lastUsedBySlot(db, null)['leg-press']).toBe('leg-press');
  });
});

describe('blocks and the clock', () => {
  it('walkBlocks: a warm-up, rolling climbs that end at the peak, and a cool-down that add up to the walk', () => {
    expect(walkBlocks(30, 5).map((b) => [b.label, b.minutes, b.inclinePct, b.speed])).toEqual([
      ['Warm-up', 5, 1, 2.9],
      ['Climb 1', 10, 4, 3.1],
      ['Climb 2', 10, 5, 3.1],
      ['Cool-down', 5, 0, 2.5],
    ]);
    expect(walkBlocks(25, 4).map((b) => [b.minutes, b.inclinePct])).toEqual([[5, 1], [10, 3], [5, 4], [5, 0]]);
    for (const dur of [25, 30, 35, 40, 45]) {
      for (const pct of [0, 1, 4, 6, 8]) {
        const blocks = walkBlocks(dur, pct);
        expect(blocks.reduce((a, b) => a + b.minutes, 0)).toBe(dur);
        expect(Math.max(...blocks.map((b) => b.inclinePct ?? 0))).toBe(Math.max(pct, Math.min(1, pct)));
        expect(blocks.every((b) => (b.inclinePct ?? 0) >= 0 && (b.inclinePct ?? 0) <= 8)).toBe(true);
      }
    }
    // Steeper climbs are walked a little slower (spec §9.1).
    expect(walkBlocks(30, 8).find((b) => b.inclinePct === 8)?.speed).toBe(2.9);
  });

  it('walkPosition is wall-clock: block, time left in it, and done at the end', () => {
    const plan = { step: { action: 'hold', durationMin: 30, peakInclinePct: 5, lastChange: null }, at: { kind: 'walk', durationMin: 30, inclinePct: 5, capped: false, next: { durationMin: 30, peakInclinePct: 5, lastChange: null } }, cap: 8 } as const;
    const d = createWalkDraft({ clientId: uuid(1), sequenceNo: 13, gymClientId: null, plan, now: T0 });
    expect(walkPosition(d, T0 + 7 * MIN + 18_000)).toMatchObject({ blockIndex: 1, blockLeftMs: 7 * MIN + 42_000, totalMs: 30 * MIN });
    expect(walkPosition(d, T0 + 31 * MIN)).toMatchObject({ done: true, positionMs: 30 * MIN, walkedMs: 30 * MIN, blockIndex: 3 });
  });
});

/** The stored draft of a saved walk, rebuilt (the "kill after the save" case). */
function loadWalkFromRow(clientId: string): WalkDraft {
  const plan = planWalk(db, { sequenceNo: 13, equipment: BIG_BOX });
  return createWalkDraft({ clientId, sequenceNo: 13, gymClientId: null, plan, now: T0 });
}
