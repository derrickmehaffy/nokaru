/**
 * Two sessions sharing a sequenceNo ("Do this again" reuses the current highest plan number, PM
 * ruling 1; two offline devices can too). Every reader that picks "the last session" breaks the tie
 * by startedAt: the later one is last time. Each case checks the shared number reads exactly as if
 * the earlier session had the number before it.
 */
import { createDb, type Db } from '@/data/db';
import { liftSeries } from '@/features/progress/lifts';
import { lastWeights, listSessions, nextSequenceNo, saveSession, type SessionDraftInput } from '../data';
import { lastUsedBySlot } from '../lastUsed';
import { personalBests, strengthSessions } from '../personalBest';
import { hintFor } from '../progress';
import { sessionsOn } from '../reviewData';
import { nextTimeLines, strengthRows } from '../reviewNextTime';
import type { WorkoutSet } from '../schema';

const EARLY = 'b0000000-0000-4000-8000-00000000000e';
const LATE = 'b0000000-0000-4000-8000-00000000000f';
const OLDER = 'b0000000-0000-4000-8000-000000000001';
const DAY = '2026-11-20';

const set = (exerciseId: string, setIndex: number, weight: number, reps: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight,
  unit: 'lb',
  reps,
  done: true,
  ...o,
});

function s(clientId: string, seq: number, startedAt: string, sets: WorkoutSet[], localDate = DAY): SessionDraftInput {
  return { clientId, localDate, startedAt, endedAt: new Date(Date.parse(startedAt) + 50 * 60_000).toISOString(), sequenceNo: seq, sets, cardio: [] };
}

/**
 * An older session (4 of them before), then EARLY and LATE on the same day. `earlySeq` is EARLY's
 * number: 5 shares it with LATE, 4 is the reference (strictly earlier).
 */
function seeded(earlySeq: number): Db {
  const db = createDb('memory');
  saveSession(db, s(OLDER, earlySeq === 5 ? 4 : 3, '2026-11-18T18:00:00.000Z', [set('leg-press', 1, 180, 12), set('seated-row', 1, 60, 12)], '2026-11-18'));
  // EARLY: heavier leg press (200), the row as itself
  saveSession(db, s(EARLY, earlySeq, '2026-11-20T10:00:00.000Z', [set('leg-press', 1, 200, 12), set('leg-press', 2, 200, 12), set('seated-row', 1, 70, 12)]));
  // LATE (the repeat): lighter leg press (150, a drop: back-off reads previousTop), the row as the cable row
  saveSession(db, s(LATE, 5, '2026-11-20T17:00:00.000Z', [set('leg-press', 1, 150, 8), set('leg-press', 2, 150, 8), set('seated-row', 1, 80, 12, { swapId: 'cable-row' })]));
  return db;
}

let tie: Db;
let ref: Db;
beforeEach(() => {
  tie = seeded(5);
  ref = seeded(4);
});

const noSeq = <T extends { sequenceNo?: number }>(o: T) => ({ ...o, sequenceNo: undefined });

it('nextSequenceNo: the shared number + 1', () => {
  expect(nextSequenceNo(tie)).toBe(6);
  expect(nextSequenceNo(ref)).toBe(6);
});

it('Move\'s recent sessions (listSessions): the later of the two first', () => {
  expect(listSessions(tie, 3).map((r) => r.clientId)).toEqual([LATE, EARLY, OLDER]);
  expect(listSessions(tie, 3).map((r) => r.clientId)).toEqual(listSessions(ref, 3).map((r) => r.clientId));
});

it("History's day rows (sessionsOn): in start order", () => {
  expect(sessionsOn(tie, DAY).map((r) => r.clientId)).toEqual([EARLY, LATE]);
  expect(sessionsOn(tie, DAY).map((r) => r.clientId)).toEqual(sessionsOn(ref, DAY).map((r) => r.clientId));
});

it('last time (lastWeights): the later session, and previousTop from the earlier one sharing its number', () => {
  const last = lastWeights(tie)['leg-press'];
  expect(last).toMatchObject({ weight: 150, reps: [8, 8], sequenceNo: 5, previousTop: { weight: 200, unit: 'lb' } });
  expect(noSeq(last)).toEqual(noSeq(lastWeights(ref)['leg-press']));
  // By gym too (both at the null gym)
  const here = lastWeights(tie, { gym: null })['leg-press'].here!;
  expect(here.previousTop).toEqual({ weight: 200, unit: 'lb' });
  expect(noSeq(here)).toEqual(noSeq(lastWeights(ref, { gym: null })['leg-press'].here!));
});

it('the progression hint (and so the pre-fill) reads the later session, the earlier as previousTop', () => {
  const hint = hintFor(lastWeights(tie)['leg-press'], 'leg-press');
  expect(hint).toEqual(hintFor(lastWeights(ref)['leg-press'], 'leg-press'));
});

it('last-used swaps (lastUsedBySlot): the later session’s choice', () => {
  expect(lastUsedBySlot(tie, null)['seated-row']).toBe('cable-row');
  expect(lastUsedBySlot(tie, null)).toEqual(lastUsedBySlot(ref, null));
});

it('personal bests: earlier sessions sharing the number are "before"', () => {
  const pbs = personalBests(strengthSessions(tie));
  // EARLY beat OLDER's leg press; LATE (lighter) beat nothing
  expect(pbs.get(EARLY)).toEqual(new Set(['leg-press', 'seated-row']));
  expect(pbs.get(LATE)).toBeUndefined();
  expect(pbs).toEqual(personalBests(strengthSessions(ref)));
});

it("the review's next-time line: the earlier session sharing the number is the earlier top", () => {
  const rowsTie = strengthRows(tie);
  const rowsRef = strengthRows(ref);
  for (const id of [EARLY, LATE]) {
    const a = nextTimeLines(rowsTie.find((r) => r.clientId === id)!, rowsTie);
    const b = nextTimeLines(rowsRef.find((r) => r.clientId === id)!, rowsRef);
    expect([id, a]).toEqual([id, b]);
  }
  expect(nextTimeLines(rowsTie.find((r) => r.clientId === LATE)!, rowsTie).get('leg-press')).toBeDefined();
});

it('the LiftChart series: points in start order', () => {
  const pick = (db: Db) =>
    liftSeries(
      strengthRows(db).map((r) => ({ ...r, localDate: DAY })),
      'lb',
    ).map((x) => ({ id: x.exerciseId, points: x.points.map((p) => ({ ...p, sequenceNo: undefined })) }));
  const legPress = pick(tie).find((x) => x.id === 'leg-press')!;
  expect(legPress.points.map((p) => p.value)).toEqual([180, 200, 150]);
  expect(pick(tie)).toEqual(pick(ref));
});
