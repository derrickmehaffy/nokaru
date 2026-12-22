/**
 * The shared shapes and rules of live gym logging (docs/contracts/mcp-live-gym.md §2, §3, §5, §6):
 * the snapshot's bounds and closed exercise ids, the commands' kinds and fields, the phone's result,
 * `projectLive` on the queue, and the plausibility check.
 */
import {
  LIVE_MAX_QUEUE,
  LiveCommand,
  LiveCommandResult,
  LiveSnapshot,
  implausibleSet,
  projectLive,
  type LiveSetRef,
} from '../../src/shared/gym/live';

const SESSION = '0b8f3c1e-4a5d-4e2f-9a7b-1c2d3e4f5a6b';
const ID = (n: number) => `0b8f3c1e-4a5d-4e2f-9a7b-1c2d3e4f5a${n.toString(16).padStart(2, '0')}`;
const AT = '2026-12-02T18:30:00.000Z';
const ref = (exerciseId: string, setIndex: number): LiveSetRef => ({ exerciseId, setIndex });

const snapshot = {
  sessionClientId: SESSION,
  openedAt: '2026-12-02T18:00:00.000Z',
  version: 4,
  units: 'lb',
  current: { exerciseId: 'goblet-squat', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 3, reps: 8, weight: 60 },
  next: { exerciseId: 'db-row', sets: 3, reps: 10, weight: 25 },
  restEndsAt: null,
  queue: [ref('goblet-squat', 1), ref('goblet-squat', 2), ref('goblet-squat', 3), ref('db-row', 4), ref('db-row', 5)],
  exercises: [{ exerciseId: 'goblet-squat', sets: [{ setIndex: 0, warmup: true, reps: 8, weight: 30, done: true }] }],
};

describe('LiveSnapshot (§2)', () => {
  it('parses the snapshot, ids and numbers only', () => {
    expect(LiveSnapshot.parse(snapshot).queue).toHaveLength(5);
  });

  it('exerciseId is a closed set: a library id or "user"', () => {
    expect(LiveSnapshot.safeParse({ ...snapshot, queue: [ref('user', 0)] }).success).toBe(true);
    for (const bad of ['Leg day <b>', 'not-an-exercise', '', 'USER']) {
      expect(LiveSnapshot.safeParse({ ...snapshot, queue: [ref(bad, 0)] }).success).toBe(false);
    }
  });

  it('variant (1.9.1) is optional on current, next and each exercise: a library id, never "user" or free text', () => {
    const v = (variant: string) => ({
      ...snapshot,
      current: { ...snapshot.current, variant },
      next: { ...snapshot.next, variant },
      exercises: [{ ...snapshot.exercises[0], variant }],
    });
    expect(LiveSnapshot.parse(v('db-row')).current?.variant).toBe('db-row');
    expect(LiveSnapshot.parse(snapshot).current?.variant).toBeUndefined();
    for (const bad of ['user', 'Lying leg curl', 'not-an-exercise', '']) {
      expect(LiveSnapshot.safeParse({ ...snapshot, current: { ...snapshot.current, variant: bad } }).success).toBe(false);
      expect(LiveSnapshot.safeParse({ ...snapshot, next: { ...snapshot.next, variant: bad } }).success).toBe(false);
      expect(LiveSnapshot.safeParse({ ...snapshot, exercises: [{ ...snapshot.exercises[0], variant: bad }] }).success).toBe(false);
    }
  });

  it.each([
    ['a gym name', { gymName: 'Downtown' }],
    ['a note on a set', { exercises: [{ exerciseId: 'goblet-squat', sets: [{ setIndex: 0, warmup: true, reps: 8, weight: 30, done: true, note: 'x' }] }] }],
    ['61 queued sets', { queue: Array.from({ length: LIVE_MAX_QUEUE + 1 }, (_, i) => ref('goblet-squat', i % 60)) }],
    ['reps over 50', { current: { ...snapshot.current, reps: 51 } }],
    ['a weight over 2000', { next: { ...snapshot.next, weight: 2001 } }],
    ['a set index of 60', { queue: [ref('goblet-squat', 60)] }],
    ['a negative version', { version: -1 }],
    ['another unit', { units: 'stone' }],
  ])('refuses %s', (_n, extra) => {
    expect(LiveSnapshot.safeParse({ ...snapshot, ...extra }).success).toBe(false);
  });
});

describe('LiveCommand (§3)', () => {
  const setDone = { clientId: ID(1), sessionClientId: SESSION, kind: 'set_done', expectedSet: ref('goblet-squat', 1), reps: 8, weight: 60, unit: 'lb', undoes: null, at: AT };

  it('each kind carries only its own fields', () => {
    expect(LiveCommand.safeParse(setDone).success).toBe(true);
    expect(LiveCommand.safeParse({ ...setDone, kind: 'do_later', expectedSet: null, reps: null, weight: null, unit: null }).success).toBe(true);
    expect(LiveCommand.safeParse({ ...setDone, kind: 'undo', expectedSet: null, reps: null, weight: null, unit: null, undoes: ID(9) }).success).toBe(true);
    // set_done without its numbers, do_later with a set, undo without what it undoes
    expect(LiveCommand.safeParse({ ...setDone, weight: null }).success).toBe(false);
    expect(LiveCommand.safeParse({ ...setDone, kind: 'do_later' }).success).toBe(false);
    expect(LiveCommand.safeParse({ ...setDone, kind: 'undo', expectedSet: null, reps: null, weight: null, unit: null }).success).toBe(false);
    expect(LiveCommand.safeParse({ ...setDone, undoes: ID(9) }).success).toBe(false);
  });

  it('no free text: unknown keys and other kinds are refused', () => {
    expect(LiveCommand.safeParse({ ...setDone, note: 'say this' }).success).toBe(false);
    expect(LiveCommand.safeParse({ ...setDone, kind: 'next_exercise' }).success).toBe(false);
    expect(LiveCommand.safeParse({ ...setDone, kind: 'skip' }).success).toBe(false);
  });

  it('the result takes the enums only, and a refusal goes with refused', () => {
    expect(LiveCommandResult.safeParse({ status: 'applied' }).success).toBe(true);
    expect(LiveCommandResult.safeParse({ status: 'refused', refusal: 'already_done' }).success).toBe(true);
    for (const bad of [{ status: 'refused' }, { status: 'applied', refusal: 'changed' }, { status: 'done' }, { status: 'refused', refusal: 'because' }, { status: 'applied', at: AT }]) {
      expect(LiveCommandResult.safeParse(bad).success).toBe(false);
    }
  });
});

describe('projectLive (§5): the queue only, never the gym day’s order', () => {
  const done = (n: number, set: LiveSetRef) => ({ clientId: ID(n), kind: 'set_done' as const, expectedSet: set, undoes: null });
  const later = (n: number) => ({ clientId: ID(n), kind: 'do_later' as const, expectedSet: null, undoes: null });
  const undo = (n: number, of: number) => ({ clientId: ID(n), kind: 'undo' as const, expectedSet: null, undoes: ID(of) });

  it('with nothing pending, the snapshot’s queue', () => {
    expect(projectLive(snapshot, []).current).toEqual(ref('goblet-squat', 1));
  });

  it('set_done takes its set out, so "done" twice logs set 1, then set 2', () => {
    const p = projectLive(snapshot, [done(1, ref('goblet-squat', 1)), done(2, ref('goblet-squat', 2))]);
    expect(p.current).toEqual(ref('goblet-squat', 3));
    expect(p.queue).toHaveLength(3);
  });

  it('do_later moves every queued set of the current lift to the end, in order', () => {
    expect(projectLive(snapshot, [later(1)]).queue).toEqual([ref('db-row', 4), ref('db-row', 5), ref('goblet-squat', 1), ref('goblet-squat', 2), ref('goblet-squat', 3)]);
  });

  it('undo puts the set back at the front, pending or already applied', () => {
    expect(projectLive(snapshot, [done(1, ref('goblet-squat', 1)), undo(2, 1)]).current).toEqual(ref('goblet-squat', 1));
    // The phone already applied command 1, so the snapshot no longer queues set 1
    const after = { queue: snapshot.queue.slice(1) };
    expect(projectLive(after, [undo(2, 1)], new Map([[ID(1), ref('goblet-squat', 1)]])).current).toEqual(ref('goblet-squat', 1));
  });

  it('undo never queues a set twice: the phone’s own Undo already put it back (QA 3 on #520)', () => {
    // Command 1 was applied, then unticked on the phone, so the snapshot queues set 1 again
    const p = projectLive(snapshot, [undo(2, 1)], new Map([[ID(1), ref('goblet-squat', 1)]]));
    expect(p.queue).toEqual(snapshot.queue);
  });

  it('an undo of something unknown, or twice, changes nothing more', () => {
    expect(projectLive(snapshot, [undo(2, 7)]).queue).toEqual(snapshot.queue);
    const p = projectLive(snapshot, [done(1, ref('goblet-squat', 1)), undo(2, 1), undo(3, 1)]);
    expect(p.queue).toEqual(snapshot.queue);
  });

  it('a set not in the queue (ticked on the phone meanwhile) is skipped; the inputs are never changed', () => {
    const before = JSON.stringify(snapshot.queue);
    expect(projectLive(snapshot, [done(1, ref('leg-press', 0))]).queue).toEqual(snapshot.queue);
    expect(JSON.stringify(snapshot.queue)).toBe(before);
  });

  it('an empty queue: no current set, and do_later is a no-op', () => {
    expect(projectLive({ queue: [] }, [later(1)])).toMatchObject({ queue: [], current: null, closed: false });
  });
});

describe('implausibleSet (§6): a usability check before logging', () => {
  it.each([
    [8, 60, 60, null],
    [8, 45.5, 60, null], // 24.2% under
    [8, 45, 60, 'weight_far'], // exactly 25%
    [8, 75, 60, 'weight_far'],
    [10, 9, 90, 'tenfold'],
    [10, 900, 90, 'tenfold'],
    [0, 60, 60, 'reps_range'],
    [31, 60, 60, 'reps_range'],
    [1, 60, 60, null],
    [30, 60, 60, null],
    [8, 0, 60, 'weight_far'], // a spoken 0 on a weighted plan: likely misheard (QA 3)
    [12, 0, 0, null], // body weight: reps only
    [40, 0, 0, 'reps_range'],
  ])('%d reps at %d against a plan of %d: %s', (reps, weight, plannedWeight, out) => {
    expect(implausibleSet({ reps, weight, plannedWeight })).toBe(out);
  });
});

describe('implausibleSet: assisted lifts (#1125)', () => {
  it('a drop set on an assisted lift is more help: above the plan is fine, well below asks', () => {
    expect(implausibleSet({ reps: 8, weight: 60, plannedWeight: 40, drop: true, assisted: true })).toBeNull();
    expect(implausibleSet({ reps: 8, weight: 20, plannedWeight: 40, drop: true, assisted: true })).toBe('weight_far');
    // Not a drop set: far either way still asks, and a tenfold slip still asks
    expect(implausibleSet({ reps: 8, weight: 60, plannedWeight: 40, assisted: true })).toBe('weight_far');
    expect(implausibleSet({ reps: 8, weight: 400, plannedWeight: 40, drop: true, assisted: true })).toBe('tenfold');
  });
});

describe('implausibleSet: drop sets (#1033)', () => {
  it('a drop set below the plan is fine; a tenfold slip, a 0, a heavier one and the reps still ask', () => {
    expect(implausibleSet({ reps: 8, weight: 60, plannedWeight: 100 })).toBe('weight_far');
    expect(implausibleSet({ reps: 8, weight: 60, plannedWeight: 100, drop: true })).toBeNull();
    expect(implausibleSet({ reps: 8, weight: 10, plannedWeight: 100, drop: true })).toBe('tenfold');
    expect(implausibleSet({ reps: 8, weight: 0, plannedWeight: 100, drop: true })).toBe('weight_far');
    expect(implausibleSet({ reps: 8, weight: 140, plannedWeight: 100, drop: true })).toBe('weight_far');
    expect(implausibleSet({ reps: 45, weight: 60, plannedWeight: 100, drop: true })).toBe('reps_range');
  });
});
