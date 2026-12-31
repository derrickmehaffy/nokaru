/**
 * Changing a past session's lift, or adding one (docs/contracts/mcp-past-sets.md §7, #1195):
 * change_past_lift and add_past_lift. Figures are made up (kg, odd steps).
 */
import { randomUUID } from 'node:crypto';

import { offWrite } from '../../src/lib/mcp-tool-areas';
import { gymEditTools } from '../../src/mcp-tools/gym-edit';
import { localDateOf } from '../../src/shared/dates';
import { TYPES } from '../helpers/fixtures';
import { callTool, errorOf, issueGrant, okOf, q, seedUser, shift, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const SESSION = 'api::workout-session.workout-session';
const CHANGE = 'api::mcp-change.mcp-change';
const today = () => localDateOf(new Date(), 'UTC');

type Set = {
  exerciseId: string;
  swapId?: string | null;
  setIndex: number;
  warmup: boolean;
  weight: number;
  unit: 'lb' | 'kg';
  reps: number | null;
  done: boolean;
  doneAt?: string | null;
  hr: unknown;
  effort?: string;
  tag?: string;
  eased?: boolean;
};
const set = (exerciseId: string, setIndex: number, weight: number, over: Partial<Set> = {}): Set => ({ exerciseId, swapId: null, setIndex, warmup: false, weight, unit: 'kg', reps: 9, done: true, doneAt: null, hr: null, ...over });

/** A lat-pulldown slot done on the assisted machine (help), and a chest-press slot. */
const planSets = (): Set[] => [
  set('lat-pulldown', 0, 23, { swapId: 'assisted-pullup', reps: 7, hr: { avg: 103, max: 117, recoveryDrop: 11 } }),
  set('lat-pulldown', 1, 23, { swapId: 'assisted-pullup', reps: 7 }),
  set('chest-press', 0, 31.5, { effort: 'ok' }),
  set('chest-press', 1, 31.5, { tag: 'failure', eased: true }),
];
const planSlots = () => [
  { exerciseId: 'lat-pulldown', outcome: 'swapped', reason: 'preference', order: 1 },
  { exerciseId: 'chest-press', outcome: 'done', order: 2 },
];

async function session(owner: number, over: Record<string, unknown> = {}, sets: Set[] = planSets()) {
  const day = (over.localDate as string | undefined) ?? shift(today(), -3);
  return (await q(SESSION).create({
    data: { owner, clientId: randomUUID(), localDate: day, startedAt: `${day}T08:00:00.000Z`, endedAt: `${day}T09:00:00.000Z`, sequenceNo: 1, planWeek: 1, sets, cardio: [], ...over },
  })) as { id: number; documentId: string; updatedAt: string };
}
type Stored = { sets: Set[]; slots: unknown; supersets: unknown; setsRev: number | null; updatedAt: string | Date };
const stored = async (id: number) => (await q(SESSION).findOne({ where: { id }, select: ['sets', 'slots', 'supersets', 'setsRev', 'updatedAt'] })) as Stored;
const ofSlot = (sets: Set[], id: string) => sets.filter((s) => s.exerciseId === id);

let alice: McpUser;
let bob: McpUser;
let token: string;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  // this file makes more than a day's worth of changes on one grant; the caps have their own tests
  getStrapi().config.set('plugin::end-users-mcp.writeCaps', { perGrantPerDay: 100_000, perUserPerDay: 100_000 });
  alice = await seedUser('Lift Alice');
  bob = await seedUser('Lift Bob');
  token = (await issueGrant(alice, { gym: 'write' })).raw;
});
afterAll(async () => {
  await teardownStrapi();
});

const call = (name: string, args: Record<string, unknown>, raw = token) => callTool(raw, name, { clientId: randomUUID(), ...args });

describe('change_past_lift (§7a)', () => {
  it('a plan slot gets the new lift as its swap; weights, reps, effort, tag, eased, hr, slots and groups stay', async () => {
    const s = await session(alice.id, { slots: planSlots(), supersets: [{ exerciseIds: ['lat-pulldown', 'chest-press'] }] });
    const before = await stored(s.id);
    const out = okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'chest-press', newExercise: 'incline-chest-press' }));
    expect(out).toMatchObject({ status: 'saved', sessionId: s.documentId, say: 'Changed chest press to incline chest press (machine) (2 sets).' });
    expect(out.exercise.userExercise ?? out.exercise.exercise).toBe('incline-chest-press');
    const after = await stored(s.id);
    expect(ofSlot(after.sets, 'chest-press')).toEqual(ofSlot(before.sets, 'chest-press').map((x) => ({ ...x, swapId: 'incline-chest-press' })));
    expect(after.slots).toEqual(before.slots);
    expect(after.supersets).toEqual(before.supersets);
    expect(ofSlot(after.sets, 'lat-pulldown')).toEqual(ofSlot(before.sets, 'lat-pulldown'));
    expect(after.setsRev).toBe((before.setsRev ?? 0) + 1);
    expect(new Date(after.updatedAt).getTime()).toBeGreaterThan(new Date(before.updatedAt).getTime());
  });

  it('changing a swap back to the slot’s own lift removes the swap', async () => {
    const s = await session(alice.id);
    okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'assisted-pullup', newExercise: 'lat-pulldown', confirm: true }));
    const after = ofSlot((await stored(s.id)).sets, 'lat-pulldown');
    expect(after.every((x) => x.swapId == null)).toBe(true);
    expect(after.map((x) => [x.weight, x.reps])).toEqual([
      [23, 7],
      [23, 7],
    ]);
  });

  it('assisted to external with weights asks first and writes nothing; confirm writes it', async () => {
    const s = await session(alice.id);
    const before = await stored(s.id);
    const asked = okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'assisted-pullup', newExercise: 'cable-row' }));
    expect(asked.status).toBe('needs_confirmation');
    expect(asked.say).toMatch(/^Change assisted pull-up machine to seated cable row \(2 sets\)\? The weights mean something different on seated cable row \(on the old lift the weight was help\)\./);
    expect(asked.exercise.sets).toHaveLength(2);
    expect(await stored(s.id)).toEqual(before);
    expect(await q(CHANGE).count({ where: { entryDocumentId: s.documentId } })).toBe(0);
    okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'assisted-pullup', newExercise: 'cable-row', confirm: true }));
    expect(ofSlot((await stored(s.id)).sets, 'lat-pulldown').map((x) => x.swapId)).toEqual(['cable-row', 'cable-row']);
  });

  it('weightFactor scales every set, warm-ups too, rounded to 0.01; an unlikely factor asks first', async () => {
    const s = await session(alice.id, {}, [set('chest-press', 0, 13, { warmup: true }), set('chest-press', 1, 31), set('chest-press', 2, 31)]);
    okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'chest-press', newExercise: 'db-bench', weightFactor: 0.45 }));
    expect((await stored(s.id)).sets.map((x) => [x.swapId, x.weight])).toEqual([
      ['db-bench', 5.85],
      ['db-bench', 13.95],
      ['db-bench', 13.95],
    ]);
    const odd = okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'db-bench', newExercise: 'barbell-bench-press', weightFactor: 3 }));
    expect(odd).toMatchObject({ status: 'needs_confirmation' });
    expect(odd.say).toContain('with every weight times 3');
    expect((await stored(s.id)).sets.map((x) => x.swapId)).toEqual(['db-bench', 'db-bench', 'db-bench']);
  });

  it('an added lift is renamed in its sets, its slots entry and its group', async () => {
    const sets = [...planSets(), set('face-pull', 0, 9.5, { reps: 13 }), set('face-pull', 1, 9.5, { reps: 13 })];
    const slots = [...planSlots(), { exerciseId: 'face-pull', added: true, outcome: 'done', order: 3 }];
    const s = await session(alice.id, { slots, supersets: [{ exerciseIds: ['chest-press', 'face-pull'] }] }, sets);
    okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'face-pull', newExercise: 'db-row' }));
    const after = await stored(s.id);
    expect(ofSlot(after.sets, 'face-pull')).toEqual([]);
    expect(ofSlot(after.sets, 'db-row').map((x) => [x.setIndex, x.weight, x.reps, x.swapId ?? null])).toEqual([
      [0, 9.5, 13, null],
      [1, 9.5, 13, null],
    ]);
    expect(after.slots).toEqual([...planSlots(), { exerciseId: 'db-row', added: true, outcome: 'done', order: 3 }]);
    expect(after.supersets).toEqual([{ exerciseIds: ['chest-press', 'db-row'] }]);
  });

  it('refused, writing nothing: the same lift, one already there, a non-library id, an added lift to a plan slot, sets over two slots', async () => {
    const slots = [...planSlots(), { exerciseId: 'face-pull', added: true, outcome: 'done', order: 3 }];
    const s = await session(alice.id, { slots }, [...planSets(), set('face-pull', 0, 9.5)]);
    const two = await session(alice.id, {}, [set('chest-press', 0, 31.5, { swapId: 'db-bench' }), set('shoulder-press', 0, 15.5, { swapId: 'db-bench' })]);
    const before = [await stored(s.id), await stored(two.id)];
    const err = (args: Record<string, unknown>, id = s.documentId) => call('change_past_lift', { sessionId: id, ...args }).then(errorOf);
    expect(await err({ exercise: 'chest-press', newExercise: 'chest-press' })).toBe('That exercise is already that lift. Nothing was saved.');
    expect(await err({ exercise: 'chest-press', newExercise: 'assisted-pullup' })).toMatch(/already has that lift.*update_past_set/);
    expect(await err({ exercise: 'chest-press', newExercise: 'not-a-lift' })).toMatch(/lift in the Nokaru library/);
    expect(await err({ exercise: 'chest-press', newExercise: 'constructor' })).toMatch(/lift in the Nokaru library/);
    expect(await err({ exercise: 'face-pull', newExercise: 'leg-press' })).toMatch(/isn’t one of the plan’s lifts/);
    expect(await err({ exercise: 'no-such-lift', newExercise: 'db-row' })).toMatch(/no such exercise/);
    expect(await err({ exercise: 'db-bench', newExercise: 'barbell-bench-press' }, two.documentId)).toMatch(/in the app/);
    expect([await stored(s.id), await stored(two.id)]).toEqual(before);
  });
});

describe('add_past_lift (§7b)', () => {
  it('adds the sets warm-ups first from setIndex 0, done at the session’s end, with the slots entry', async () => {
    const s = await session(alice.id, { slots: planSlots() });
    const out = okOf(
      await call('add_past_lift', {
        sessionId: s.documentId,
        exercise: 'face-pull',
        sets: [{ reps: 13, weight: 9.5, effort: 'easy' }, { reps: 15, weight: 4.5, warmup: true }, { reps: 12, weight: 9.5, tag: 'failure' }],
      })
    );
    expect(out).toMatchObject({ status: 'saved', say: 'Added face pull (cable) with 3 sets.' });
    const after = await stored(s.id);
    const day = shift(today(), -3);
    expect(after.sets.slice(0, 4)).toEqual(planSets());
    expect(after.sets.slice(4)).toEqual([
      { exerciseId: 'face-pull', setIndex: 0, warmup: true, weight: 4.5, unit: 'kg', reps: 15, done: true, doneAt: `${day}T09:00:00.000Z`, hr: null },
      { exerciseId: 'face-pull', setIndex: 1, warmup: false, weight: 9.5, unit: 'kg', reps: 13, done: true, doneAt: `${day}T09:00:00.000Z`, hr: null, effort: 'easy' },
      { exerciseId: 'face-pull', setIndex: 2, warmup: false, weight: 9.5, unit: 'kg', reps: 12, done: true, doneAt: `${day}T09:00:00.000Z`, hr: null, tag: 'failure' },
    ]);
    expect(after.slots).toEqual([...planSlots(), { exerciseId: 'face-pull', added: true, outcome: 'done', order: 3 }]);
  });

  it('a session without slots keeps none; unit is the sent one', async () => {
    const s = await session(alice.id);
    okOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'db-row', unit: 'lb', sets: [{ reps: 11, weight: 27.5 }] }));
    const after = await stored(s.id);
    expect(after.slots ?? null).toBeNull();
    expect(ofSlot(after.sets, 'db-row')).toMatchObject([{ setIndex: 0, unit: 'lb', weight: 27.5 }]);
  });

  it('groupWith: a new group with an ungrouped lift, joins a pair, refuses a group of three', async () => {
    const s = await session(alice.id);
    okOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'chest-dip', sets: [{ reps: 6 }, { reps: 6 }], groupWith: 'assisted-pullup' }));
    expect((await stored(s.id)).supersets).toEqual([{ exerciseIds: ['lat-pulldown', 'chest-dip'] }]);
    const out = okOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'face-pull', sets: [{ reps: 13, weight: 9.5 }], groupWith: 'chest-dip' }));
    expect(out.say).toBe('Added face pull (cable) with 1 set, grouped with dip (chest-leaning).');
    expect((await stored(s.id)).supersets).toEqual([{ exerciseIds: ['lat-pulldown', 'chest-dip', 'face-pull'] }]);
    const before = await stored(s.id);
    expect(errorOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'db-row', sets: [{ reps: 9, weight: 13 }], groupWith: 'face-pull' }))).toBe('That group already has three lifts. Nothing was saved.');
    expect(await stored(s.id)).toEqual(before);
  });

  it('refused, writing nothing: a plan slot id, a lift already there, a non-catalogue id, no working set, past the set cap', async () => {
    const s = await session(alice.id);
    const before = await stored(s.id);
    const err = (args: Record<string, unknown>) => call('add_past_lift', { sessionId: s.documentId, sets: [{ reps: 9, weight: 13 }], ...args }).then(errorOf);
    expect(await err({ exercise: 'leg-press' })).toMatch(/isn’t one of the plan’s lifts/);
    expect(await err({ exercise: 'assisted-pullup' })).toMatch(/already has that lift.*add_past_set/);
    expect(await err({ exercise: 'not-a-lift' })).toMatch(/isn’t one of the plan’s lifts/);
    expect(await err({ exercise: 'toString' })).toMatch(/isn’t one of the plan’s lifts/);
    expect(await err({ exercise: 'db-row', sets: [{ reps: 15, weight: 4.5, warmup: true }] })).toBe('Send at least one working set. Nothing was saved.');
    expect(await err({ exercise: 'db-row', groupWith: 'no-such-lift' })).toMatch(/no such exercise to group with/);
    const full = await session(alice.id, {}, Array.from({ length: 50 }, (_, i) => set('chest-press', i, 31.5)));
    const cap = await call('add_past_lift', { sessionId: full.documentId, exercise: 'db-row', sets: Array.from({ length: 11 }, () => ({ reps: 9, weight: 13 })) });
    expect(errorOf(cap)).toMatch(/at most 60 sets/);
    expect(await stored(s.id)).toEqual(before);
  });

  it('a tenfold slip between sent sets asks first and writes nothing; confirm writes it', async () => {
    const s = await session(alice.id);
    const before = await stored(s.id);
    const args = { sessionId: s.documentId, exercise: 'db-row', sets: [{ reps: 9, weight: 13 }, { reps: 9, weight: 130 }] };
    const asked = okOf(await call('add_past_lift', args));
    expect(asked).toMatchObject({ status: 'needs_confirmation' });
    expect(asked.say).toBe('Add one-arm dumbbell row with 2 sets: 9 at 13 kilograms, 9 at 130 kilograms? Ask the user, then call again with confirm.');
    expect(asked.exercise.sets).toEqual([]);
    expect(await stored(s.id)).toEqual(before);
    okOf(await call('add_past_lift', { ...args, confirm: true }));
    expect(ofSlot((await stored(s.id)).sets, 'db-row').map((x) => x.weight)).toEqual([13, 130]);
  });
});

describe('both tools: scope, access, idempotency, change log and undo (§7c)', () => {
  it('someone else’s, tombstoned, unfinished and 31-day-old sessions answer No such session', async () => {
    const sessions = [await session(bob.id), await session(alice.id, { deletedAt: new Date().toISOString() }), await session(alice.id, { endedAt: null }), await session(alice.id, { localDate: shift(today(), -31) })];
    for (const s of sessions) {
      const before = await stored(s.id);
      expect(errorOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'chest-press', newExercise: 'db-bench' }))).toBe('No such session.');
      expect(errorOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'db-row', sets: [{ reps: 9, weight: 13 }] }))).toBe('No such session.');
      expect(await stored(s.id)).toEqual(before);
    }
  });

  it('gym at read: the off answer; neither tool is on the gym connector', async () => {
    const s = await session(alice.id);
    const before = await stored(s.id);
    const { raw } = await issueGrant(alice, { gym: 'read' });
    expect(errorOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'chest-press', newExercise: 'db-bench' }, raw))).toBe(offWrite('gym'));
    expect(errorOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'db-row', sets: [{ reps: 9, weight: 13 }] }, raw))).toBe(offWrite('gym'));
    expect(await stored(s.id)).toEqual(before);
    for (const tool of gymEditTools().filter((t) => ['change_past_lift', 'add_past_lift'].includes(t.name))) expect(tool).not.toHaveProperty('connector');
  });

  it('the same clientId twice writes once and answers saved', async () => {
    const s = await session(alice.id);
    const clientId = randomUUID();
    const args = { clientId, sessionId: s.documentId, exercise: 'db-row', sets: [{ reps: 9, weight: 13 }] };
    okOf(await callTool(token, 'add_past_lift', args));
    expect(okOf(await callTool(token, 'add_past_lift', args))).toMatchObject({ status: 'saved', say: 'Already saved.' });
    expect(ofSlot((await stored(s.id)).sets, 'db-row')).toHaveLength(1);
    expect(await q(CHANGE).count({ where: { entryClientId: clientId } })).toBe(1);
  });

  it('listed with pastSet null and pastLift ids; undo restores the sets, groups and slots', async () => {
    const u = await seedUser('Lia Lift');
    const raw = (await issueGrant(u, { gym: 'write' })).raw;
    const s = await session(u.id, { slots: planSlots() });
    const before = await stored(s.id);
    okOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'chest-dip', sets: [{ reps: 6 }], groupWith: 'assisted-pullup' }, raw));
    const list = async () =>
      ((await request().get('/api/me/claude-changes?include=workout_sets').set(as(u.token))).body.changes as Array<{ id: number; documentId: string; tool: string; undoable: boolean; pastSet: unknown; pastLift?: unknown }>).filter(
        (c) => c.documentId === s.documentId
      );
    const [added] = await list();
    expect(added).toMatchObject({ tool: 'add_past_lift', undoable: true, pastSet: null, pastLift: { action: 'add', from: null, to: 'chest-dip' } });
    const undone = await request().post(`/api/me/claude-changes/${added.id}/undo`).set(as(u.token));
    expect(undone.status).toBe(200);
    const back = await stored(s.id);
    expect(back.sets).toEqual(before.sets);
    expect(back.slots).toEqual(before.slots);
    // the session had no groups: undo puts back "none", not an empty list (QA 3 on #1204)
    expect(before.supersets).toBeNull();
    expect(back.supersets).toBeNull();

    okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'chest-press', newExercise: 'db-bench' }, raw));
    const [changed] = await list();
    expect(changed).toMatchObject({ tool: 'change_past_lift', pastSet: null, pastLift: { action: 'change', from: 'chest-press', to: 'db-bench' } });
    expect((await request().post(`/api/me/claude-changes/${changed.id}/undo`).set(as(u.token))).status).toBe(200);
    expect((await stored(s.id)).sets).toEqual(before.sets);
  });

  it('a stored pastLift id that isn’t a library lift reads as null', async () => {
    const u = await seedUser('Ida Ids');
    const raw = (await issueGrant(u, { gym: 'write' })).raw;
    const s = await session(u.id);
    okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'chest-press', newExercise: 'db-bench' }, raw));
    const row = (await q(CHANGE).findOne({ where: { entryDocumentId: s.documentId } })) as { id: number; snapshot: Record<string, unknown> };
    const read = async () => ((await request().get('/api/me/claude-changes?include=workout_sets').set(as(u.token))).body.changes as Array<{ documentId: string; pastLift?: unknown }>).find((c) => c.documentId === s.documentId)?.pastLift;
    for (const [from, to] of [
      ['<b>x</b>', 'constructor'],
      ['__proto__', 'toString'],
    ]) {
      await q(CHANGE).update({ where: { id: row.id }, data: { snapshot: { ...row.snapshot, pastLift: { action: 'change', from, to } } } });
      expect(await read()).toEqual({ action: 'change', from: null, to: null });
    }
  });
});

describe('review cases (QA 3 and Security on #1197)', () => {
  const list = async (u: McpUser, documentId: string) =>
    ((await request().get('/api/me/claude-changes?include=workout_sets').set(as(u.token))).body.changes as Array<{ id: number; documentId: string; undoable: boolean }>).filter((c) => c.documentId === documentId);

  it('weightFactor: a weight over 2000 is refused before any question; 0.4 and 2.5 don’t ask, 0.39 and 2.51 do; outside 0.1–10 is refused', async () => {
    const heavy = await session(alice.id, {}, [set('chest-press', 0, 250), set('chest-press', 1, 250)]);
    const before = await stored(heavy.id);
    expect(errorOf(await call('change_past_lift', { sessionId: heavy.documentId, exercise: 'chest-press', newExercise: 'db-bench', weightFactor: 10 }))).toBe('With that factor a weight would be over 2000. Nothing was saved.');
    expect(errorOf(await call('change_past_lift', { sessionId: heavy.documentId, exercise: 'chest-press', newExercise: 'db-bench', weightFactor: 10, confirm: true }))).toBe('With that factor a weight would be over 2000. Nothing was saved.');
    for (const weightFactor of [0.05, 11]) expect(errorOf(await call('change_past_lift', { sessionId: heavy.documentId, exercise: 'chest-press', newExercise: 'db-bench', weightFactor }))).toBeTruthy();
    expect(await stored(heavy.id)).toEqual(before);
    for (const [factor, status] of [
      [0.39, 'needs_confirmation'],
      [2.51, 'needs_confirmation'],
      [0.4, 'saved'],
      [2.5, 'saved'],
    ] as const) {
      const s = await session(alice.id, {}, [set('chest-press', 0, 31)]);
      expect(okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'chest-press', newExercise: 'db-bench', weightFactor: factor })).status).toBe(status);
    }
  });

  it('a plan slot whose exerciseId is newExercise but was done as another lift doesn’t block the change', async () => {
    const s = await session(alice.id, {}, [set('chest-press', 0, 31, { swapId: 'db-bench' }), set('shoulder-press', 0, 15.5)]);
    okOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'shoulder-press', newExercise: 'chest-press' }));
    expect((await stored(s.id)).sets.map((x) => [x.exerciseId, x.swapId ?? null])).toEqual([
      ['chest-press', 'db-bench'],
      ['shoulder-press', 'chest-press'],
    ]);
  });

  it('__proto__, constructor and toString are refused as exercise, newExercise and groupWith', async () => {
    const s = await session(alice.id);
    const before = await stored(s.id);
    for (const bad of ['__proto__', 'constructor', 'toString']) {
      expect(errorOf(await call('change_past_lift', { sessionId: s.documentId, exercise: bad, newExercise: 'db-bench' }))).toMatch(/no such exercise/);
      expect(errorOf(await call('change_past_lift', { sessionId: s.documentId, exercise: 'chest-press', newExercise: bad }))).toMatch(/lift in the Nokaru library/);
      expect(errorOf(await call('add_past_lift', { sessionId: s.documentId, exercise: bad, sets: [{ reps: 9, weight: 13 }] }))).toMatch(/isn’t one of the plan’s lifts/);
      expect(errorOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'db-row', sets: [{ reps: 9, weight: 13 }], groupWith: bad }))).toMatch(/no such exercise to group with/);
    }
    expect(await stored(s.id)).toEqual(before);
  });

  it('add_past_lift: no unit on a session with no sets, and a 21st slots entry, are refused; a drop set is never the reference', async () => {
    const empty = await session(alice.id, {}, []);
    expect(errorOf(await call('add_past_lift', { sessionId: empty.documentId, exercise: 'db-row', sets: [{ reps: 9, weight: 13 }] }))).toBe('Send unit (lb or kg). Nothing was saved.');
    okOf(await call('add_past_lift', { sessionId: empty.documentId, exercise: 'chest-dip', sets: [{ reps: 6 }] }));
    const full = Array.from({ length: 20 }, (_, i) => ({ exerciseId: `lift-${String.fromCharCode(97 + i)}`, outcome: 'done', order: i + 1 }));
    const crowded = await session(alice.id, { slots: full });
    expect(errorOf(await call('add_past_lift', { sessionId: crowded.documentId, exercise: 'db-row', sets: [{ reps: 9, weight: 13 }] }))).toBe('That session already has as many lifts as it can hold. Nothing was saved.');
    expect((await stored(crowded.id)).slots).toEqual(full);
    // 12.5 is checked against 13, not the drop set's 9 (which would be 39% off)
    const s = await session(alice.id);
    const out = okOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'db-row', sets: [{ reps: 9, weight: 13 }, { reps: 9, weight: 9, tag: 'drop' }, { reps: 9, weight: 12.5 }] }));
    expect(out.status).toBe('saved');
  });

  it('the snapshot keeps the sets, slots and groups from before, through a weight factor and an added-lift rename', async () => {
    const sets = [...planSets(), set('face-pull', 0, 9.5, { reps: 13 })];
    const slots = [...planSlots(), { exerciseId: 'face-pull', added: true, outcome: 'done', order: 3 }];
    const groups = [{ exerciseIds: ['chest-press', 'face-pull'] }];
    const s = await session(alice.id, { slots, supersets: groups }, sets);
    const before = await stored(s.id);
    const clientId = randomUUID();
    okOf(await callTool(token, 'change_past_lift', { clientId, sessionId: s.documentId, exercise: 'face-pull', newExercise: 'db-row', weightFactor: 1.5 }));
    const row = (await q(CHANGE).findOne({ where: { entryClientId: clientId } })) as { snapshot: Record<string, unknown> };
    expect(row.snapshot).toMatchObject({ sets: before.sets, slots: before.slots, supersets: before.supersets, pastLift: { action: 'change', from: 'face-pull', to: 'db-row' } });
    expect(row.snapshot).not.toHaveProperty('pastSet');
    expect(typeof row.snapshot.afterArrays).toBe('string');
  });

  it('a groupWith add on a session with no groups keeps null in the snapshot, and undo brings back null, not [] (QA 3 on #1204)', async () => {
    const u = await seedUser('Noa Null');
    const raw = (await issueGrant(u, { gym: 'write' })).raw;
    const s = await session(u.id, { slots: planSlots() });
    expect((await stored(s.id)).supersets).toBeNull();
    const clientId = randomUUID();
    okOf(await callTool(raw, 'add_past_lift', { clientId, sessionId: s.documentId, exercise: 'chest-dip', sets: [{ reps: 6 }], groupWith: 'assisted-pullup' }));
    expect((await stored(s.id)).supersets).toEqual([{ exerciseIds: ['lat-pulldown', 'chest-dip'] }]);
    const change = (await q(CHANGE).findOne({ where: { entryClientId: clientId } })) as { id: number; snapshot: Record<string, unknown> };
    expect(change.snapshot).toHaveProperty('supersets', null);
    const [row] = await list(u, s.documentId);
    expect((await request().post(`/api/me/claude-changes/${row.id}/undo`).set(as(u.token))).status).toBe(200);
    expect((await stored(s.id)).supersets).toBeNull();
  });

  it('after a later slots-only or groups-only change the row isn’t undoable, and undo is 409 changed_since with nothing reverted', async () => {
    const u = await seedUser('Sid Slots');
    const raw = (await issueGrant(u, { gym: 'write' })).raw;
    for (const later of [{ slots: [{ exerciseId: 'chest-press', outcome: 'done', order: 1 }] }, { supersets: [] }]) {
      const s = await session(u.id, { slots: planSlots() });
      okOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'chest-dip', sets: [{ reps: 6 }], groupWith: 'assisted-pullup' }, raw));
      expect((await list(u, s.documentId))[0].undoable).toBe(true);
      await q(SESSION).update({ where: { id: s.id }, data: later });
      const mid = await stored(s.id);
      const [row] = await list(u, s.documentId);
      expect(row.undoable).toBe(false);
      const res = await request().post(`/api/me/claude-changes/${row.id}/undo`).set(as(u.token));
      expect(res.status).toBe(409);
      expect(JSON.stringify(res.body)).toContain('changed_since');
      expect(await stored(s.id)).toEqual(mid);
    }
  });

  it('an Edit-sets PUT whose slots reconcile changes only slots leaves the row not undoable, and undo is 409 changed_since (Security on #1202)', async () => {
    const u = await seedUser('Rio Reconcile');
    const raw = (await issueGrant(u, { gym: 'write' })).raw;
    // face-pull was done but has no slots entry yet, so the next Edit-sets PUT gives it one
    // without changing any set.
    const s = await session(u.id, { slots: planSlots() }, [...planSets(), set('face-pull', 0, 9.5, { reps: 13 })]);
    okOf(await call('add_past_lift', { sessionId: s.documentId, exercise: 'chest-dip', sets: [{ reps: 6 }] }, raw));
    expect((await list(u, s.documentId))[0].undoable).toBe(true);
    const after = await stored(s.id);
    const path = TYPES.find((t) => t.name === 'workout-session')!.path;
    expect((await request().put(`${path}/${s.documentId}`).set(as(u.token)).send({ data: { sets: after.sets } })).status).toBe(200);
    const mid = await stored(s.id);
    expect(mid.sets).toEqual(after.sets);
    expect(mid.slots).toEqual([...(after.slots as unknown[]), { exerciseId: 'face-pull', added: true, outcome: 'done', order: 4 }]);
    const [row] = await list(u, s.documentId);
    expect(row.undoable).toBe(false);
    const res = await request().post(`/api/me/claude-changes/${row.id}/undo`).set(as(u.token));
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain('changed_since');
    expect(await stored(s.id)).toEqual(mid);
  });
});
