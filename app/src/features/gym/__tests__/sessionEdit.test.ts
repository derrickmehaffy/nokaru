/**
 * Fixing a saved session's sets (sessionEdit.ts, spec 2026-12-02 §4): the edit's rules, and Save as
 * one outbox update carrying the whole `sets` array, offline too. setIndex stays stable (a removed
 * set leaves a gap, an added one takes the next free index), a set the edit didn't touch goes back
 * exactly as it came, and a changed one says its doneAt and hr outright.
 */
import { eq } from 'drizzle-orm';
import { MAX_SETS, SLOTS, WorkoutSessionInput } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb } from '@/data/db.memory';
import { listOps } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { lastWeights, onSessionsChanged, saveSession } from '../data';
import { personalBests, strengthSessions } from '../personalBest';
import { nextTimeLines, strengthRows } from '../reviewNextTime';
import { workoutSessions, type WorkoutSet } from '../schema';
import {
  addEditLift,
  addEditSet,
  canAddLiftId,
  canAddSet,
  canChangeLift,
  changeEditLift,
  groupWithOptions,
  liftChangeAsks,
  liftChangeFactor,
  liftEditsOpen,
  canRemove,
  editChanged,
  editedSets,
  editLifts,
  nextSetIndex,
  removeEditSet,
  saveSessionEdit,
  setEditWeight,
  startEdit,
  stepEditReps,
  toggleEditDone,
  toggleEditWarmup,
} from '../sessionEdit';

const [A, B] = SLOTS;
const S0 = 'b3000000-0000-4000-8000-000000000000';
const S1 = 'b3000000-0000-4000-8000-000000000001';
const ENDED = '2026-12-01T19:00:00.000Z';
const HR = { avg: 120, max: 140, recoveryDrop: 20 };

const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 90,
  unit: 'lb',
  reps: 10,
  done: true,
  doneAt: `2026-12-01T18:${String(10 + setIndex).padStart(2, '0')}:00.000Z`,
  hr: setIndex === 1 ? HR : null,
  ...o,
});
const SETS: WorkoutSet[] = [
  set(A, 0, { warmup: true, weight: 45 }),
  set(A, 1),
  set(A, 2, { reps: 9 }),
  set(A, 3, { done: false, reps: null, doneAt: null, hr: null }),
  set(B, 1, { weight: 50 }),
];

let db: Db;
const local = (id = S1) => db.select().from(workoutSessions).where(eq(workoutSessions.clientId, id)).get()!;
const keyAt = (exerciseId: string, setIndex: number, e = startEdit(local())) => e.sets.find((s) => s.exerciseId === exerciseId && s.setIndex === setIndex)!.key;

beforeEach(() => {
  setClock(() => Date.parse('2026-12-02T20:00:00.000Z'));
  resetSyncRuntime();
  resetAppConfig();
  useNetwork.setState({ online: true });
  db = createMemoryDb();
  // An earlier session: A at 95 × 10 (so S1's 90s are no personal best)
  saveSession(db, {
    clientId: S0,
    localDate: '2026-11-28',
    startedAt: '2026-11-28T18:00:00.000Z',
    endedAt: '2026-11-28T19:00:00.000Z',
    sequenceNo: 3,
    sets: [set(A, 1, { weight: 95 }), set(A, 2, { weight: 95 })],
    cardio: [],
  });
  saveSession(db, {
    clientId: S1,
    localDate: '2026-12-01',
    startedAt: '2026-12-01T18:00:00.000Z',
    endedAt: ENDED,
    sequenceNo: 4,
    sets: SETS,
    cardio: [{ kind: 'warmup', minutes: 5 }],
  });
  db.delete(outbox).run(); // the creates have gone out
});
afterEach(() => {
  setClock(null);
  resetAppConfig();
});

describe('the edit', () => {
  it('opens with every saved set, grouped by lift in setIndex order; an undone set shows the reps before it', () => {
    const e = startEdit(local());
    expect(editChanged(e)).toBe(false);
    const lifts = editLifts(e);
    expect(lifts.map((l) => l.exerciseId)).toEqual([A, B]);
    expect(lifts[0].sets.map((s) => [s.setIndex, s.warmup, s.done, s.reps, s.weight])).toEqual([
      [0, true, true, 10, 45],
      [1, false, true, 10, 90],
      [2, false, true, 9, 90],
      [3, false, false, 9, 90],
    ]);
  });

  it('a weight change: only that set changes; every other set is the very object it was, doneAt and hr included', () => {
    let e = startEdit(local());
    e = setEditWeight(e, keyAt(A, 2, e), 100);
    expect(editChanged(e)).toBe(true);
    const out = editedSets(e, local().sets, ENDED);
    expect(out).toHaveLength(SETS.length);
    out.forEach((s, i) => {
      if (i === 2) expect(s).toEqual({ ...SETS[2], weight: 100 });
      else expect(s).toEqual(SETS[i]);
    });
    // Back to what it was: nothing changed
    e = setEditWeight(e, keyAt(A, 2, e), 90);
    expect(editChanged(e)).toBe(false);
  });

  it('removing a set leaves its setIndex unused; never a lift’s last set', () => {
    let e = startEdit(local());
    e = removeEditSet(e, keyAt(A, 2, e));
    const out = editedSets(e, local().sets, ENDED);
    expect(out.filter((s) => s.exerciseId === A).map((s) => s.setIndex)).toEqual([0, 1, 3]);
    const onlyB = keyAt(B, 1, e);
    expect(canRemove(e, onlyB)).toBe(false);
    expect(removeEditSet(e, onlyB)).toBe(e);
  });

  it('"Add a set" takes the next free setIndex (never a removed one) and the weight and reps of the set above, not done', () => {
    let e = startEdit(local());
    e = setEditWeight(e, keyAt(A, 3, e), 100);
    e = removeEditSet(e, keyAt(A, 3, e));
    expect(nextSetIndex(e, A)).toBe(4);
    e = addEditSet(e, A);
    const added = e.sets.find((s) => !(s.key in e.orig))!;
    // The set above is now Set 2 (setIndex 2): 90 lb × 9
    expect(added).toMatchObject({ exerciseId: A, setIndex: 4, weight: 90, reps: 9, done: false, warmup: false });
    e = toggleEditDone(e, added.key);
    const out = editedSets(e, local().sets, ENDED);
    // After the lift's last set, so a lift's sets stay together
    expect(out.map((s) => [s.exerciseId, s.setIndex])).toEqual([
      [A, 0],
      [A, 1],
      [A, 2],
      [A, 4],
      [B, 1],
    ]);
    expect(out[3]).toEqual({ exerciseId: A, setIndex: 4, warmup: false, weight: 90, unit: 'lb', reps: 9, done: true, doneAt: ENDED, hr: null });
  });

  it('an added set keeps the lift’s swap', () => {
    db.update(workoutSessions)
      .set({ sets: SETS.map((s) => (s.exerciseId === B ? { ...s, swapId: 'db-row' } : s)) })
      .where(eq(workoutSessions.clientId, S1))
      .run();
    const e = addEditSet(startEdit(local()), B);
    const out = editedSets(e, local().sets, ENDED);
    expect(out.filter((s) => s.exerciseId === B).map((s) => [s.setIndex, s.swapId])).toEqual([
      [1, 'db-row'],
      [2, 'db-row'],
    ]);
  });

  it('no set past the caps: setIndex up to MAX_SETS − 1, and MAX_SETS sets in the session', () => {
    db.update(workoutSessions)
      .set({ sets: [set(A, MAX_SETS - 1)] })
      .where(eq(workoutSessions.clientId, S1))
      .run();
    const e = startEdit(local());
    expect(nextSetIndex(e, A)).toBeNull();
    expect(canAddSet(e, A)).toBe(false);
    expect(addEditSet(e, A)).toBe(e);
  });

  it('no set past the session’s cap: with MAX_SETS sets, "Add a set" adds nothing to any lift', () => {
    // 60 sets, 10 per lift: every lift's next setIndex (10) is free, only the session is full
    const full = SLOTS.flatMap((slot) => Array.from({ length: MAX_SETS / SLOTS.length }, (_, i) => set(slot, i, { hr: null })));
    expect(full).toHaveLength(MAX_SETS);
    db.update(workoutSessions).set({ sets: full }).where(eq(workoutSessions.clientId, S1)).run();
    const e = startEdit(local());
    for (const slot of SLOTS) {
      expect([slot, nextSetIndex(e, slot)]).toEqual([slot, 10]);
      expect([slot, canAddSet(e, slot)]).toEqual([slot, false]);
      expect(addEditSet(e, slot)).toBe(e);
    }
    // One removed: there is room again
    const less = removeEditSet(e, keyAt(A, 9, e));
    expect(canAddSet(less, A)).toBe(true);
  });

  it('warm-up ⇄ working keeps the set’s setIndex, doneAt and hr', () => {
    let e = startEdit(local());
    e = toggleEditWarmup(e, keyAt(A, 0, e));
    e = toggleEditWarmup(e, keyAt(A, 1, e));
    const out = editedSets(e, local().sets, ENDED);
    expect(out[0]).toEqual({ ...SETS[0], warmup: false });
    expect(out[1]).toEqual({ ...SETS[1], warmup: true });
    expect(out[1].hr).toEqual(HR);
  });

  it('ticked done: doneAt is the session’s endedAt and the reps shown are saved; unticked: doneAt, hr and reps null, said outright', () => {
    let e = startEdit(local());
    e = stepEditReps(e, keyAt(A, 3, e), 1);
    e = toggleEditDone(e, keyAt(A, 3, e));
    e = toggleEditDone(e, keyAt(A, 1, e));
    const out = editedSets(e, local().sets, ENDED);
    expect(out[3]).toEqual({ ...SETS[3], done: true, reps: 10, doneAt: ENDED, hr: null });
    expect(out[1]).toEqual({ ...SETS[1], done: false, reps: null, doneAt: null, hr: null });
    expect(Object.keys(out[1])).toEqual(expect.arrayContaining(['doneAt', 'hr']));
    // Ticked again in the same edit: back as it came (its own doneAt and hr)
    e = toggleEditDone(e, keyAt(A, 1, e));
    expect(editedSets(e, local().sets, ENDED)[1]).toEqual(SETS[1]);
  });

  it('a changed set without doneAt or hr (saved before v1.4) gets them as null; an untouched one stays without', () => {
    const bare = SETS.map(({ doneAt: _d, hr: _h, ...rest }) => rest);
    db.update(workoutSessions).set({ sets: bare }).where(eq(workoutSessions.clientId, S1)).run();
    const e = setEditWeight(startEdit(local()), keyAt(A, 1), 95);
    const out = editedSets(e, local().sets, ENDED);
    expect(out[1]).toEqual({ ...bare[1], weight: 95, doneAt: null, hr: null });
    expect(out[2]).toEqual(bare[2]);
    expect('doneAt' in out[2]).toBe(false);
  });

  it('keeps keys it doesn’t know on a set, changed or not (a later `eased` must go back as it was)', () => {
    const withEased = SETS.map((s) => ({ ...s, eased: false }));
    db.update(workoutSessions).set({ sets: withEased }).where(eq(workoutSessions.clientId, S1)).run();
    const e = setEditWeight(startEdit(local()), keyAt(A, 1), 95);
    const out = editedSets(e, local().sets, ENDED);
    expect(out.every((s) => (s as { eased?: boolean }).eased === false)).toBe(true);
  });

  it('applies onto the row as it is at Save: a heart rate read meanwhile is kept', () => {
    const e = setEditWeight(startEdit(local()), keyAt(A, 2), 100);
    const late = { avg: 130, max: 150, recoveryDrop: 22 };
    const now = local().sets.map((s) => (s.exerciseId === A && s.setIndex === 2 ? { ...s, hr: late } : s));
    expect(editedSets(e, now, ENDED)[2]).toEqual({ ...SETS[2], weight: 100, hr: late });
  });
});

describe('Save', () => {
  it('one outbox update with the whole sets array, and nothing else; the local row has it at once', async () => {
    const before = local();
    const e = setEditWeight(startEdit(before), keyAt(A, 2), 100);
    await expect(saveSessionEdit(db, S1, e)).resolves.toBe(true);
    const ops = listOps(db);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ entity: 'workout_sessions', clientId: S1, op: 'update' });
    expect(Object.keys(ops[0].payload as object)).toEqual(['sets']);
    const sent = (ops[0].payload as { sets: WorkoutSet[] }).sets;
    expect(sent).toEqual(SETS.map((s, i) => (i === 2 ? { ...s, weight: 100 } : s)));
    // Valid as the shared schema has it (gaps allowed, no uniqueness rule)
    expect(WorkoutSessionInput.shape.sets.safeParse(sent).success).toBe(true);
    const after = local();
    expect(after.sets).toEqual(sent);
    // Never the plan or times
    for (const k of ['startedAt', 'endedAt', 'sequenceNo', 'planWeek', 'localDate', 'cardio', 'effort', 'enrichment'] as const) {
      expect([k, after[k]]).toEqual([k, before[k]]);
    }
  });

  it('a setIndex gap is a valid update', async () => {
    const e = removeEditSet(startEdit(local()), keyAt(A, 1));
    await saveSessionEdit(db, S1, e);
    const sent = (listOps(db)[0].payload as { sets: WorkoutSet[] }).sets;
    expect(sent.filter((s) => s.exerciseId === A).map((s) => s.setIndex)).toEqual([0, 2, 3]);
  });

  it('applies the edit to the row as it is at Save: a heart rate read while editing is kept (changed set and untouched set)', async () => {
    const e = setEditWeight(startEdit(local()), keyAt(A, 2), 100);
    // The band synced while the edit was open: Sets 1 and 2 get a reading on the row
    const late = { avg: 131, max: 152, recoveryDrop: 23 };
    db.update(workoutSessions)
      .set({ sets: local().sets.map((s) => (s.exerciseId === A && (s.setIndex === 1 || s.setIndex === 2) ? { ...s, hr: late } : s)) })
      .where(eq(workoutSessions.clientId, S1))
      .run();
    await saveSessionEdit(db, S1, e);
    const sent = (listOps(db)[0].payload as { sets: WorkoutSet[] }).sets;
    expect(sent[1]).toEqual({ ...SETS[1], hr: late });
    expect(sent[2]).toEqual({ ...SETS[2], weight: 100, hr: late });
    expect(local().sets[2].hr).toEqual(late);
  });

  it('nothing changed: writes nothing', async () => {
    await expect(saveSessionEdit(db, S1, startEdit(local()))).resolves.toBe(false);
    expect(listOps(db)).toEqual([]);
  });

  it('an unfinished session is never edited', async () => {
    db.update(workoutSessions).set({ endedAt: null }).where(eq(workoutSessions.clientId, S1)).run();
    const e = setEditWeight(startEdit(local()), keyAt(A, 2), 100);
    await expect(saveSessionEdit(db, S1, e)).resolves.toBe(false);
    expect(listOps(db)).toEqual([]);
  });

  it('offline: saved on the phone and queued, as any other write', async () => {
    useNetwork.setState({ online: false });
    const e = setEditWeight(startEdit(local()), keyAt(A, 2), 100);
    await saveSessionEdit(db, S1, e);
    expect(local().sets[2].weight).toBe(100);
    expect(listOps(db)).toHaveLength(1);
    expect(listOps(db)[0].status).toBe('pending');
  });

  it('tells the sessions’ readers (Move, the gym day’s last time) that sessions changed', async () => {
    const heard = jest.fn();
    const off = onSessionsChanged(heard);
    const e = setEditWeight(startEdit(local()), keyAt(A, 2), 100);
    await saveSessionEdit(db, S1, e);
    off();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('Change lift and Add a lift (mcp-past-sets.md §7)', () => {
  const liftOf = (e: ReturnType<typeof startEdit>, id: string) => editLifts(e).find((l) => l.exerciseId === id)!;

  it('only on a session from the last 30 days', () => {
    expect(liftEditsOpen('2026-12-01', '2026-12-31')).toBe(true);
    expect(liftEditsOpen('2026-12-01', '2027-01-01')).toBe(false);
    expect(liftEditsOpen('2026-12-02', '2026-12-01')).toBe(false);
  });

  it('a plan slot becomes a swap on every set, warm-ups too, everything else kept; back to its own lift removes the swap', () => {
    const row = local();
    let e = startEdit(row);
    expect(canChangeLift(e, liftOf(e, A), 'barbell-back-squat')).toBe(true);
    // The lift it is now, or one already in the session, can't be picked
    expect(canChangeLift(e, liftOf(e, A), A)).toBe(false);
    expect(canChangeLift(e, liftOf(e, A), B)).toBe(false);
    e = changeEditLift(e, liftOf(e, A), 'barbell-back-squat');
    const out = editedSets(e, row.sets, ENDED);
    out.forEach((s, i) => {
      if (SETS[i].exerciseId === A) expect(s).toEqual({ ...SETS[i], swapId: 'barbell-back-squat' });
      else expect(s).toBe(row.sets[i]);
    });
    expect(editLifts(e)[0]).toMatchObject({ exerciseId: A, variant: 'barbell-back-squat' });
    // Back to the slot's own lift: no swap, so nothing changed
    e = changeEditLift(e, liftOf(e, A), A);
    expect(editChanged(e)).toBe(false);
  });

  it('two dumbbells to a barbell offers ×2; differing loads with weight ask first', () => {
    const db2 = startEdit({ sets: [set('db-bench', 1, { weight: 40 })] });
    expect(liftChangeFactor(liftOf(db2, 'db-bench'), 'barbell-bench-press')).toBe(2);
    expect(liftChangeFactor(liftOf(db2, 'db-bench'), 'incline-db-press')).toBeNull();
    const assisted = startEdit({ sets: [set('assisted-pullup', 1, { weight: 50 })] });
    expect(liftChangeAsks(liftOf(assisted, 'assisted-pullup'), 'chest-dip')).toBe(true);
    const noWeight = startEdit({ sets: [set('assisted-pullup', 1, { weight: 0 })] });
    expect(liftChangeAsks(liftOf(noWeight, 'assisted-pullup'), 'chest-dip')).toBe(false);
    // The factor scales every set, rounded to 0.01
    const scaled = changeEditLift(db2, liftOf(db2, 'db-bench'), 'barbell-bench-press', 2);
    expect(scaled.sets[0]).toMatchObject({ exerciseId: 'barbell-bench-press', weight: 80 });
  });

  it('a barbell total to two dumbbells offers ×½ (QA 2 on #1201); an assisted lift converts neither way', () => {
    const bar = startEdit({ sets: [set('barbell-bench-press', 1, { weight: 80 })] });
    expect(liftChangeFactor(liftOf(bar, 'barbell-bench-press'), 'db-bench')).toBe(0.5);
    const halved = changeEditLift(bar, liftOf(bar, 'barbell-bench-press'), 'db-bench', 0.5);
    expect(halved.sets[0]).toMatchObject({ exerciseId: 'db-bench', weight: 40 });
    // An assisted lift's number is the help, never a load to double or halve
    const assisted = startEdit({ sets: [set('assisted-pullup', 1, { weight: 50 })] });
    expect(liftChangeFactor(liftOf(assisted, 'assisted-pullup'), 'db-bench')).toBeNull();
    const db2 = startEdit({ sets: [set('db-bench', 1, { weight: 40 })] });
    expect(liftChangeFactor(liftOf(db2, 'db-bench'), 'assisted-pullup')).toBeNull();
  });

  it('an added lift takes the new id on its sets and in its group; it stays an added lift', () => {
    let e = startEdit({ sets: [...SETS, set('db-bench', 0)], supersets: [{ exerciseIds: [B, 'db-bench'] }] });
    const added = liftOf(e, 'db-bench');
    // Never a plan slot id
    expect(canChangeLift(e, added, 'chest-press')).toBe(false);
    e = changeEditLift(e, added, 'barbell-bench-press');
    expect(e.sets.at(-1)).toMatchObject({ exerciseId: 'barbell-bench-press', swapId: null });
    expect(e.groups).toEqual([{ exerciseIds: [B, 'barbell-bench-press'] }]);
    expect(editChanged(e)).toBe(true);
  });

  it('Add a lift: a catalogue lift not in the session, one done working set; it can join a group of 2 or make one', () => {
    useAppConfig.setState({ supersets: true });
    let e = startEdit(local());
    expect(canAddLiftId(e, A)).toBe(false);
    expect(canAddLiftId(e, 'not-a-lift')).toBe(false);
    expect(canAddLiftId(e, 'chest-dip')).toBe(true);
    // Only lifts with a done working set can be grouped with
    expect(groupWithOptions(e, editLifts(e)).map((l) => l.exerciseId)).toEqual([A, B]);
    e = addEditLift(e, 'chest-dip', 'lb', B);
    expect(e.sets.at(-1)).toMatchObject({ exerciseId: 'chest-dip', swapId: null, setIndex: 0, warmup: false, done: true, weight: 0, unit: 'lb' });
    expect(e.groups).toEqual([{ exerciseIds: [B, 'chest-dip'] }]);
    // A group of 3 has no room
    e = addEditLift(e, 'bench-dip', 'lb', 'chest-dip');
    expect(e.groups).toEqual([{ exerciseIds: [B, 'chest-dip', 'bench-dip'] }]);
    expect(groupWithOptions(e, editLifts(e)).map((l) => l.exerciseId)).toEqual([A]);
    const out = editedSets(e, local().sets, ENDED);
    expect(out.slice(-2)).toEqual([
      { exerciseId: 'chest-dip', setIndex: 0, warmup: false, weight: 0, unit: 'lb', reps: expect.any(Number), done: true, doneAt: ENDED, hr: null },
      { exerciseId: 'bench-dip', setIndex: 0, warmup: false, weight: 0, unit: 'lb', reps: expect.any(Number), done: true, doneAt: ENDED, hr: null },
    ]);
    expect(WorkoutSessionInput.shape.sets.safeParse(out).success).toBe(true);
  });

  it('a server without supersets offers no group to join: the choice would be dropped on Save', () => {
    useAppConfig.setState({ supersets: false });
    expect(groupWithOptions(startEdit(local()), editLifts(startEdit(local())))).toEqual([]);
  });

  it('Save sends the groups only when they changed and the server keeps them, pruned to done lifts', async () => {
    useAppConfig.setState({ supersets: true });
    await saveSessionEdit(db, S1, addEditLift(startEdit(local()), 'chest-dip', 'lb', B));
    const p = listOps(db)[0].payload as { sets: WorkoutSet[]; supersets?: unknown };
    expect(p.supersets).toEqual([{ exerciseIds: [B, 'chest-dip'] }]);
    expect(local().supersets).toEqual([{ exerciseIds: [B, 'chest-dip'] }]);
    db.delete(outbox).run();
    // A change that leaves the groups alone sends none
    await saveSessionEdit(db, S1, changeEditLift(startEdit(local()), editLifts(startEdit(local()))[0], 'barbell-back-squat'));
    expect(Object.keys(listOps(db)[0].payload as object)).toEqual(['sets']);
  });
});

describe('what reads the sets follows the edit', () => {
  it('personal bests, last time and next time recompute from the saved rows', async () => {
    expect(personalBests(strengthSessions(db)).get(S1)).toBeUndefined();
    const lastBefore = lastWeights(db)[A];
    expect(lastBefore.weight).toBe(90);
    const nextBefore = nextTimeLines(local(), strengthRows(db)).get(A)?.text;

    // Both working sets at 100 × 12, and the set never done removed
    let e = startEdit(local());
    e = setEditWeight(e, keyAt(A, 1, e), 100);
    e = setEditWeight(e, keyAt(A, 2, e), 100);
    for (let i = 0; i < 2; i++) e = stepEditReps(e, keyAt(A, 1, e), 1);
    for (let i = 0; i < 3; i++) e = stepEditReps(e, keyAt(A, 2, e), 1);
    e = removeEditSet(e, keyAt(A, 3, e));
    await saveSessionEdit(db, S1, e);

    expect(personalBests(strengthSessions(db)).get(S1)).toEqual(new Set([A]));
    expect(lastWeights(db)[A]).toMatchObject({ weight: 100, reps: [12, 12] });
    expect(nextTimeLines(local(), strengthRows(db)).get(A)?.text).not.toBe(nextBefore);
  });
});
