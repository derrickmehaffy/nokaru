/**
 * More voice control, the shared part (docs/contracts/mcp-voice-control.md §2, §5–§8, §10 "Shared"):
 * the snapshot's additions, the new command kinds field by field, `projectLive` with skips, weights,
 * adds and a finish, and the catalogue search and gates `add_lift` uses.
 */
import { SLOTS } from '../../src/shared/gym/equipment';
import { EXERCISE_LIBRARY } from '../../src/shared/gym/library';
import {
  FIND_LIFT_MAX,
  LIVE_MAX_EXERCISES,
  LiveCommand,
  LiveSnapshot,
  findLifts,
  needsRackSafeties,
  projectLive,
  voiceAddGated,
  type LiveSetRef,
  type ProjectedCommand,
} from '../../src/shared/gym/live';

const SESSION = '0b8f3c1e-4a5d-4e2f-9a7b-1c2d3e4f5a6b';
const ID = (n: number) => `0b8f3c1e-4a5d-4e2f-9a7b-1c2d3e4f5a${n.toString(16).padStart(2, '0')}`;
const AT = '2026-12-02T18:30:00.000Z';
const ref = (exerciseId: string, setIndex: number): LiveSetRef => ({ exerciseId, setIndex });

const CATALOG = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string; name: string }>).map((c) => c.id);
const PLAN_IDS = new Set(
  (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((s) => s.id)])
);
/** Catalogue lifts voice may add, outside the plan's own exercises and swaps. */
const ADDABLE = CATALOG.filter((id) => !(SLOTS as readonly string[]).includes(id) && !voiceAddGated(id) && !PLAN_IDS.has(id));

const snapshot = {
  sessionClientId: SESSION,
  openedAt: '2026-12-02T18:00:00.000Z',
  version: 4,
  units: 'lb' as const,
  current: null,
  next: null,
  restEndsAt: null,
  queue: [ref('goblet-squat', 1), ref('goblet-squat', 2), ref('db-row', 4), ref('db-row', 5)],
  exercises: [
    {
      exerciseId: 'goblet-squat',
      sets: [
        { setIndex: 0, warmup: true, reps: 8, weight: 30, done: true },
        { setIndex: 1, warmup: false, reps: 8, weight: 60, done: false },
        { setIndex: 2, warmup: false, reps: 8, weight: 60, done: false },
      ],
    },
    {
      exerciseId: 'db-row',
      sets: [
        { setIndex: 4, warmup: false, reps: 10, weight: 25, done: false },
        { setIndex: 5, warmup: false, reps: 10, weight: 25, done: false },
      ],
    },
  ],
};

const cmd = (n: number, kind: ProjectedCommand['kind'], extra: Partial<ProjectedCommand> = {}): ProjectedCommand => ({ clientId: ID(n), kind, expectedSet: null, undoes: null, ...extra });

describe('the snapshot (§2)', () => {
  it('takes accepts, added and the added-lift marks, all optional', () => {
    expect(LiveSnapshot.safeParse(snapshot).success).toBe(true);
    const withAll = { ...snapshot, accepts: ['finish', 'skip_lift', 'set_weight', 'add_lift'], added: 2, exercises: [{ ...snapshot.exercises[0], added: true, skipped: true, notSetUp: true }] };
    expect(LiveSnapshot.safeParse(withAll).success).toBe(true);
  });

  it.each([
    ['an unknown kind in accepts', { accepts: ['finish', 'delete_everything'] }],
    ['added over 8', { added: 9 }],
    ['a negative added', { added: -1 }],
    ['added: false (a literal true only)', { exercises: [{ ...snapshot.exercises[0], added: false }] }],
  ])('refuses %s', (_n, extra) => {
    expect(LiveSnapshot.safeParse({ ...snapshot, ...extra }).success).toBe(false);
  });

  it('takes catalogue ids, and 22 exercises (a custom plan’s 14-lift day and 8 added; training-plans.md §8)', () => {
    expect(LiveSnapshot.safeParse({ ...snapshot, queue: [ref(ADDABLE[0], 1)] }).success).toBe(true);
    expect(LIVE_MAX_EXERCISES).toBe(22);
    const many = Array.from({ length: 22 }, (_, i) => ({ exerciseId: ADDABLE[i], sets: [] }));
    expect(LiveSnapshot.safeParse({ ...snapshot, exercises: many }).success).toBe(true);
    expect(LiveSnapshot.safeParse({ ...snapshot, exercises: [...many, { exerciseId: ADDABLE[22], sets: [] }] }).success).toBe(false);
  });

  it('customPlan is a literal true, optional', () => {
    expect(LiveSnapshot.safeParse({ ...snapshot, customPlan: true }).success).toBe(true);
    expect(LiveSnapshot.safeParse({ ...snapshot, customPlan: false }).success).toBe(false);
    expect(LiveSnapshot.safeParse({ ...snapshot, customPlan: 'yes' }).success).toBe(false);
  });
});

describe('the new kinds (§8)', () => {
  const base = { clientId: ID(1), sessionClientId: SESSION, expectedSet: null, reps: null, weight: null, unit: null, undoes: null, at: AT };

  it.each([
    ['finish', { kind: 'finish' }],
    ['skip_lift', { kind: 'skip_lift', expectedExercise: 'goblet-squat' }],
    ['set_weight', { kind: 'set_weight', expectedExercise: 'goblet-squat', weight: 70, unit: 'lb' }],
    ['add_lift', { kind: 'add_lift', addExercise: ADDABLE[0] }],
  ])('parses %s with its own fields', (_n, extra) => {
    expect(LiveCommand.safeParse({ ...base, ...extra }).success).toBe(true);
  });

  it('a set_done may carry weightOf; no other kind may', () => {
    const setDone = { ...base, kind: 'set_done', expectedSet: ref('goblet-squat', 1), reps: 8, weight: 60, unit: 'lb' };
    expect(LiveCommand.safeParse({ ...setDone, weightOf: ID(2) }).success).toBe(true);
    expect(LiveCommand.safeParse({ ...base, kind: 'finish', weightOf: ID(2) }).success).toBe(false);
  });

  it.each([
    ['skip_lift without its lift', { kind: 'skip_lift' }],
    ['skip_lift with a weight', { kind: 'skip_lift', expectedExercise: 'goblet-squat', weight: 70, unit: 'lb' }],
    ['set_weight without a weight', { kind: 'set_weight', expectedExercise: 'goblet-squat' }],
    ['set_weight without its lift', { kind: 'set_weight', weight: 70, unit: 'lb' }],
    ['add_lift without a lift', { kind: 'add_lift' }],
    ['add_lift of a plan exercise outside the catalogue', { kind: 'add_lift', addExercise: 'not-a-lift' }],
    ['finish carrying a lift', { kind: 'finish', expectedExercise: 'goblet-squat' }],
    ['do_later carrying an add', { kind: 'do_later', addExercise: ADDABLE[0] }],
    ['a set on skip_lift', { kind: 'skip_lift', expectedExercise: 'goblet-squat', expectedSet: ref('goblet-squat', 1) }],
    ['null for an absent field (an older app parses these strictly)', { kind: 'finish', expectedExercise: null }],
  ])('refuses %s', (_n, extra) => {
    expect(LiveCommand.safeParse({ ...base, ...extra }).success).toBe(false);
  });

  it('an ordinary command never needs the new fields (an older app keeps parsing it)', () => {
    expect(Object.keys(LiveCommand.parse({ ...base, kind: 'do_later' }))).toEqual(['clientId', 'sessionClientId', 'kind', 'expectedSet', 'reps', 'weight', 'unit', 'undoes', 'at']);
  });
});

describe('projectLive with the new kinds (§4–§7)', () => {
  it('skip_lift takes the lift’s queued sets out', () => {
    expect(projectLive(snapshot, [cmd(1, 'skip_lift', { expectedExercise: 'goblet-squat' })]).queue).toEqual([ref('db-row', 4), ref('db-row', 5)]);
  });

  it('an undone skip puts the lift’s undone sets back at the front, in set order, never twice', () => {
    const p = projectLive(snapshot, [cmd(1, 'skip_lift', { expectedExercise: 'goblet-squat' }), cmd(2, 'undo', { undoes: ID(1) })]);
    expect(p.queue).toEqual(snapshot.queue);
    // An applied skip (the phone published the lift as skipped): its undo puts the undone sets back
    const after = { ...snapshot, queue: [ref('db-row', 4), ref('db-row', 5)] };
    const earlier = new Map([[ID(1), cmd(1, 'skip_lift', { expectedExercise: 'goblet-squat' })]]);
    expect(projectLive(after, [cmd(2, 'undo', { undoes: ID(1) })], new Map(), earlier).queue).toEqual(snapshot.queue);
    // One set already back in the queue: not queued twice
    const partly = { ...snapshot, queue: [ref('goblet-squat', 2), ref('db-row', 4), ref('db-row', 5)] };
    expect(projectLive(partly, [cmd(2, 'undo', { undoes: ID(1) })], new Map(), earlier).queue).toEqual([ref('goblet-squat', 1), ref('goblet-squat', 2), ref('db-row', 4), ref('db-row', 5)]);
  });

  it('set_weight gives the lift a weight and keeps the order', () => {
    const p = projectLive(snapshot, [cmd(1, 'set_weight', { expectedExercise: 'goblet-squat', weight: 70, unit: 'lb' })]);
    expect(p.queue).toEqual(snapshot.queue);
    expect(p.weights.get('goblet-squat')).toEqual({ weight: 70, unit: 'lb', clientId: ID(1) });
  });

  it('an undone add takes the published lift’s queued sets out (QA 3 on #778)', () => {
    const lift = ADDABLE[0];
    const published = { ...snapshot, queue: [...snapshot.queue, ref(lift, 1), ref(lift, 2)] };
    const earlier = new Map([[ID(1), cmd(1, 'add_lift', { addExercise: lift })]]);
    expect(projectLive(published, [cmd(2, 'undo', { undoes: ID(1) })], new Map(), earlier).queue).toEqual(snapshot.queue);
    // Before the phone published it, there's nothing to take out
    expect(projectLive(snapshot, [cmd(1, 'add_lift', { addExercise: lift }), cmd(2, 'undo', { undoes: ID(1) })]).queue).toEqual(snapshot.queue);
  });

  it('finish closes the session; nothing else does', () => {
    expect(projectLive(snapshot, [cmd(1, 'finish')]).closed).toBe(true);
    expect(projectLive(snapshot, [cmd(1, 'skip_lift', { expectedExercise: 'goblet-squat' })]).closed).toBe(false);
  });
});

describe('find_lift and the add gates (§7)', () => {
  it('finds catalogue lifts by name, at most 5, ids and names only', () => {
    const found = findLifts('row');
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(FIND_LIFT_MAX);
    for (const f of found) {
      expect(Object.keys(f).sort()).toEqual(['exerciseId', 'name']);
      expect(CATALOG).toContain(f.exerciseId);
    }
    expect(findLifts('deadlift (BARBELL)')[0]).toEqual({ exerciseId: 'barbell-deadlift', name: 'Deadlift (barbell)' });
    expect(findLifts('   ')).toEqual([]);
    expect(findLifts('zzzz no such lift')).toEqual([]);
  });

  it('needsRackSafeties and voiceAddGated: an id naming an Object.prototype member is an unknown lift, not a throw', () => {
    for (const id of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(needsRackSafeties(id)).toBe(false);
      expect(voiceAddGated(id)).toBe(false);
    }
  });

  it('gates every lift that needs rack safeties or has a tier note, statically', () => {
    expect(needsRackSafeties('barbell-back-squat')).toBe(true);
    expect(needsRackSafeties('barbell-bench-press')).toBe(true);
    expect(voiceAddGated('barbell-back-squat')).toBe(true);
    expect(voiceAddGated('barbell-deadlift')).toBe(true);
    const withNote = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string; tierNote?: string }>).filter((c) => c.tierNote).map((c) => c.id);
    expect(withNote.length).toBeGreaterThan(0);
    for (const id of withNote) expect(voiceAddGated(id)).toBe(true);
    expect(ADDABLE.length).toBeGreaterThan(20);
  });
});
