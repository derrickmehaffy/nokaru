import { sql } from 'drizzle-orm';

import { createDb } from '@/data/db';
import { listOps } from '@/data/outbox';
import { lastWeights, listSessions, nextSequenceNo, saveSession, type SessionDraftInput } from '../data';
import { SLOTS } from '@nokaru/shared';
import { createDraft, doneSetCount, toSessionInput } from '../draft';
import type { SlotId } from '../library';
import type { WorkoutSet } from '../schema';

const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const UUID = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function session(seq: number, sets: WorkoutSet[], over: Partial<SessionDraftInput> = {}): SessionDraftInput {
  return {
    clientId: UUID(seq),
    localDate: '2026-11-28',
    startedAt: `2026-11-${String(10 + seq).padStart(2, '0')}T18:00:00.000Z`,
    endedAt: `2026-11-${String(10 + seq).padStart(2, '0')}T18:50:00.000Z`,
    sequenceNo: seq,
    sets,
    cardio: [{ kind: 'warmup', minutes: 5 }],
    ...over,
  };
}

const set = (exerciseId: string, setIndex: number, weight: number, reps: number | null, done = true): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight,
  unit: 'lb',
  reps,
  done,
});

describe('gym data', () => {
  it('migration 0001 creates workout_sessions', () => {
    const db = createDb('memory');
    const rows = db.all<{ name: string }>(sql`select name from sqlite_master where type='table' and name='workout_sessions'`);
    expect(rows).toHaveLength(1);
  });

  it('nextSequenceNo starts at 1 and follows saved sessions', () => {
    const db = createDb('memory');
    expect(nextSequenceNo(db)).toBe(1);
    saveSession(db, session(1, [set('leg-press', 1, 90, 10)]));
    saveSession(db, session(2, [set('leg-press', 1, 90, 10)]));
    expect(nextSequenceNo(db)).toBe(3);
  });

  it('a plan session pushes no repeat or routine keys, not even null (QA 1 on #504); a repeat keeps repeatOf', () => {
    const db = createDb('memory');
    saveSession(db, session(5, [set('leg-press', 1, 90, 10)], { repeatOf: null, routineId: null, routineName: null } as unknown as Partial<SessionDraftInput>));
    const plan = listOps(db).find((o) => o.clientId === UUID(5))!.payload as Record<string, unknown>;
    for (const k of ['repeatOf', 'routineId', 'routineName']) expect([k, k in plan]).toEqual([k, false]);
    // Left out entirely: the same
    saveSession(db, session(6, [set('leg-press', 1, 90, 10)]));
    const bare = listOps(db).find((o) => o.clientId === UUID(6))!.payload as Record<string, unknown>;
    for (const k of ['repeatOf', 'routineId', 'routineName']) expect([k, k in bare]).toEqual([k, false]);
    // A repeat sends its repeatOf, and still no routine keys
    saveSession(db, session(7, [set('leg-press', 1, 90, 10)], { repeatOf: UUID(5), routineId: null, routineName: null } as unknown as Partial<SessionDraftInput>));
    const repeat = listOps(db).find((o) => o.clientId === UUID(7))!.payload as Record<string, unknown>;
    expect(repeat.repeatOf).toBe(UUID(5));
    expect('routineId' in repeat || 'routineName' in repeat).toBe(false);
  });

  it('saves a contract-shaped row with planWeek from sequenceNo', () => {
    const db = createDb('memory');
    const row = saveSession(db, session(4, [set('leg-press', 1, 92.5, 12), set('leg-press', 2, 92.5, null, false)]));
    expect(row.planWeek).toBe(2);
    const [stored] = listSessions(db, 1);
    expect(stored.sets[0]).toEqual({
      exerciseId: 'leg-press',
      setIndex: 1,
      warmup: false,
      weight: 92.5,
      unit: 'lb',
      reps: 12,
      done: true,
    });
    expect(stored.sets[1].reps).toBeNull();
    expect(stored.cardio).toEqual([{ kind: 'warmup', minutes: 5 }]);
    expect(stored.deletedAt).toBeNull();
    expect(stored.documentId).toBeNull();
  });

  it('rejects more than 60 sets, more than 4 cardio, reps over 50', () => {
    const db = createDb('memory');
    const many = Array.from({ length: 61 }, (_, i) => set('leg-press', i % 60, 50, 10));
    expect(() => saveSession(db, session(1, many))).toThrow();
    expect(() => saveSession(db, session(1, [set('leg-press', 1, 50, 51)]))).toThrow();
    const cardio = Array.from({ length: 5 }, () => ({ kind: 'warmup' as const, minutes: 5 }));
    expect(() => saveSession(db, session(1, [], { cardio }))).toThrow();
    expect(listSessions(db, 10)).toHaveLength(0);
  });

  it('lastWeights takes each exercise from its most recent done session', () => {
    const db = createDb('memory');
    saveSession(db, session(1, [set('leg-press', 1, 80, 10), set('chest-press', 1, 40, 10)]));
    saveSession(db, session(2, [set('leg-press', 1, 90, 12), set('leg-press', 2, 90, 11), set('chest-press', 1, 45, 10, false)]));
    const last = lastWeights(db);
    expect(last['leg-press']).toMatchObject({ weight: 90, unit: 'lb', reps: [12, 11], sequenceNo: 2 });
    // Session 2's chest press wasn't done, so session 1's weight still applies.
    expect(last['chest-press']).toMatchObject({ weight: 40, sequenceNo: 1 });
    expect(last['seated-row']).toBeUndefined();
  });

  it('a new draft prefills each machine from lastWeights and saves within the contract', () => {
    const db = createDb('memory');
    saveSession(db, session(1, [set('leg-press', 1, 92.5, 10)]));
    const draft = createDraft({ clientId: UUID(9), sequenceNo: 2, localDate: '2026-11-28', now: Date.parse('2026-11-28T18:00:00Z'), gym: null, lastUsed: NO_LAST_USED, last: lastWeights(db) });
    expect(draft.exercises['leg-press'].weightText).toBe('92.5');
    expect(draft.exercises['chest-press'].weightText).toBe('');
    const input = toSessionInput(draft, Date.parse('2026-11-28T18:40:00Z'));
    expect(input.sets.length).toBeLessThanOrEqual(60);
    expect(() => saveSession(db, input)).not.toThrow();
  });

  it('summary set count excludes warm-up sets', () => {
    const d = createDraft({ clientId: UUID(8), sequenceNo: 1, localDate: '2026-11-28', now: 0, gym: null, lastUsed: NO_LAST_USED, last: {} });
    d.exercises['leg-press'].sets = d.exercises['leg-press'].sets.map((x) => ({ ...x, done: true }));
    expect(d.exercises['leg-press'].sets.filter((x) => x.done)).toHaveLength(2);
    expect(doneSetCount(d)).toBe(1);
  });
});
