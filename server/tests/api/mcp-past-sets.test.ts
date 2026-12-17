/**
 * Editing a finished gym session through the connector (docs/contracts/mcp-past-sets.md §6):
 * add_past_set, update_past_set and remove_past_set. Figures are made up (kg, odd steps).
 */
import { randomUUID } from 'node:crypto';

import { halveTwoDumbbellWeights } from '../../src/lib/dumbbell-halving';
import { offWrite } from '../../src/lib/mcp-tool-areas';
import { gymEditTools } from '../../src/mcp-tools/gym-edit';
import { localDateOf } from '../../src/shared/dates';
import { callTool, errorOf, issueGrant, okOf, q, seedUser, shift, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { inProcessLocks } from '../helpers/locks';
import { as } from '../helpers/users';

const SESSION = 'api::workout-session.workout-session';
const CHANGE = 'api::mcp-change.mcp-change';
const today = () => localDateOf(new Date(), 'UTC');

type Set = { exerciseId: string; swapId?: string | null; setIndex: number; warmup: boolean; weight: number; unit: 'lb' | 'kg'; reps: number | null; done: boolean; doneAt?: string | null; hr: unknown };
const set = (exerciseId: string, setIndex: number, weight: number, over: Partial<Set> = {}): Set => ({ exerciseId, swapId: null, setIndex, warmup: false, weight, unit: 'kg', reps: 9, done: true, doneAt: null, hr: null, ...over });

/** A chest-press slot done as a catalogue swap (a warm-up, then two working sets) and a row slot. */
const twoLifts = (): Set[] => [
  set('chest-press', 0, 17.5, { swapId: 'barbell-bench-press', warmup: true, reps: 7 }),
  set('chest-press', 1, 37.5, { swapId: 'barbell-bench-press', hr: { avg: 101, max: 121, recoveryDrop: 13 } }),
  set('chest-press', 2, 37.5, { swapId: 'barbell-bench-press' }),
  set('db-row', 0, 13, { reps: 11 }),
];

async function session(owner: number, over: Record<string, unknown> = {}, sets: Set[] = twoLifts()) {
  const day = (over.localDate as string | undefined) ?? shift(today(), -2);
  return (await q(SESSION).create({
    data: { owner, clientId: randomUUID(), localDate: day, startedAt: `${day}T08:00:00.000Z`, endedAt: `${day}T09:00:00.000Z`, sequenceNo: 1, planWeek: 1, sets, cardio: [], ...over },
  })) as { id: number; documentId: string; updatedAt: string };
}
const stored = async (id: number) => ((await q(SESSION).findOne({ where: { id }, select: ['sets', 'updatedAt'] })) as { sets: Set[]; updatedAt: string | Date });
const bench = (sets: Set[]) => sets.filter((s) => s.exerciseId === 'chest-press');

let alice: McpUser;
let bob: McpUser;
let token: string;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  alice = await seedUser('Past Alice');
  bob = await seedUser('Past Bob');
  token = (await issueGrant(alice, { gym: 'write' })).raw;
});
afterAll(async () => {
  await teardownStrapi();
});

const call = (name: string, args: Record<string, unknown>, raw = token) => callTool(raw, name, { clientId: randomUUID(), ...args });

describe('add_past_set', () => {
  it('set 1 goes before the others: later sets of the slot move up one, the warm-up and the other lift stay', async () => {
    const s = await session(alice.id);
    const out = okOf(await call('add_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', set: 1, reps: 8, weight: 32.5 }));
    expect(out).toMatchObject({ status: 'saved', sessionId: s.documentId, date: shift(today(), -2), say: 'Added set 1 to bench press (barbell): 8 at 32.5 kilograms.' });
    expect(out.exercise.exercise).toBe('barbell-bench-press');
    expect(out.exercise.sets.map((x: Set) => [x.warmup, x.weight, x.reps])).toEqual([
      [true, 17.5, 7],
      [false, 32.5, 8],
      [false, 37.5, 9],
      [false, 37.5, 9],
    ]);
    const after = await stored(s.id);
    // The new set is the catalogue swap, done at the session's end, at the index set 1 had
    expect(bench(after.sets).map((x) => [x.setIndex, x.weight, x.swapId, x.done])).toEqual([
      [0, 17.5, 'barbell-bench-press', true],
      [1, 32.5, 'barbell-bench-press', true],
      [2, 37.5, 'barbell-bench-press', true],
      [3, 37.5, 'barbell-bench-press', true],
    ]);
    expect(after.sets[1]).toMatchObject({ doneAt: `${shift(today(), -2)}T09:00:00.000Z`, hr: null });
    // Heart rate moved with its set, never onto the new one
    expect(after.sets[2].hr).toEqual({ avg: 101, max: 121, recoveryDrop: 13 });
    expect(after.sets.find((x) => x.exerciseId === 'db-row')).toMatchObject({ setIndex: 0, weight: 13 });
  });

  it('left out, `set` adds after the last of its kind, with the neighbour’s weight and unit', async () => {
    const s = await session(alice.id);
    okOf(await call('add_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', reps: 6 }));
    okOf(await call('add_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', warmup: true, reps: 5, weight: 20 }));
    const sets = bench((await stored(s.id)).sets);
    // The working set after the last; the warm-up after the last warm-up, so the working sets move up
    expect(sets.map((x) => [x.setIndex, x.warmup, x.weight, x.reps])).toEqual([
      [0, true, 17.5, 7],
      [1, true, 20, 5],
      [2, false, 37.5, 9],
      [3, false, 37.5, 9],
      [4, false, 37.5, 6],
    ]);
  });

  it('an exercise the session lacks, or a position past the end, changes nothing', async () => {
    const s = await session(alice.id);
    const before = await stored(s.id);
    expect(errorOf(await call('add_past_set', { sessionId: s.documentId, exercise: 'goblet-squat', reps: 8 }))).toBe('That session has no such exercise. Nothing was saved.');
    expect(errorOf(await call('add_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', set: 4, reps: 8 }))).toMatch(/no set 4/);
    expect(await stored(s.id)).toEqual(before);
  });

  it('a tenfold weight asks first and writes nothing; confirmed with a new clientId it is saved', async () => {
    const s = await session(alice.id);
    const args = { sessionId: s.documentId, exercise: 'barbell-bench-press', set: 1, reps: 8, weight: 375 };
    const asked = okOf(await call('add_past_set', args));
    expect(asked.status).toBe('needs_confirmation');
    expect(asked.say).toContain('Ask the user');
    expect(bench((await stored(s.id)).sets)).toHaveLength(3);
    expect(okOf(await call('add_past_set', { ...args, confirm: true })).status).toBe('saved');
    expect(bench((await stored(s.id)).sets)).toHaveLength(4);
  });
});

describe('update_past_set', () => {
  it('changes reps and weight of one set and keeps its doneAt and heart rate', async () => {
    const s = await session(alice.id);
    const out = okOf(await call('update_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', set: 1, reps: 10, weight: 35 }));
    expect(out).toMatchObject({ status: 'saved', say: 'Changed set 1 of bench press (barbell) to 10 at 35 kilograms.' });
    const sets = (await stored(s.id)).sets;
    expect(sets[1]).toMatchObject({ setIndex: 1, reps: 10, weight: 35, hr: { avg: 101, max: 121, recoveryDrop: 13 } });
    expect(sets).toHaveLength(4);
  });

  it('reps on a set that wasn’t done tick it, at the session’s end', async () => {
    const s = await session(alice.id, {}, [set('db-row', 0, 13), set('db-row', 1, 13, { reps: null, done: false })]);
    okOf(await call('update_past_set', { sessionId: s.documentId, exercise: 'db-row', set: 2, reps: 8 }));
    expect((await stored(s.id)).sets[1]).toMatchObject({ reps: 8, done: true, doneAt: `${shift(today(), -2)}T09:00:00.000Z` });
  });

  it('reps outside 1–30 ask first; with neither reps nor weight it is refused', async () => {
    const s = await session(alice.id);
    expect(okOf(await call('update_past_set', { sessionId: s.documentId, exercise: 'db-row', set: 1, reps: 45 })).status).toBe('needs_confirmation');
    expect(errorOf(await call('update_past_set', { sessionId: s.documentId, exercise: 'db-row', set: 1 }))).toBe('Send reps, weight or both. Nothing was saved.');
    expect((await stored(s.id)).sets[3].reps).toBe(11);
  });
});

describe('remove_past_set', () => {
  it('always asks first; confirmed, the set goes and its index stays unused', async () => {
    const s = await session(alice.id);
    const args = { sessionId: s.documentId, exercise: 'barbell-bench-press', set: 1 };
    expect(okOf(await call('remove_past_set', args))).toMatchObject({ status: 'needs_confirmation' });
    expect(bench((await stored(s.id)).sets)).toHaveLength(3);
    const out = okOf(await call('remove_past_set', { ...args, confirm: true }));
    expect(out).toMatchObject({ status: 'saved', say: 'Removed set 1 of bench press (barbell).' });
    expect(bench((await stored(s.id)).sets).map((x) => x.setIndex)).toEqual([0, 2]);
  });

  it('a slot’s only set stays', async () => {
    const s = await session(alice.id);
    expect(errorOf(await call('remove_past_set', { sessionId: s.documentId, exercise: 'db-row', set: 1, confirm: true }))).toMatch(/only set/);
    expect((await stored(s.id)).sets).toHaveLength(4);
  });
});

describe('which session', () => {
  it('`date` finds the one session that day; with two it asks for sessionId; with none it is No such session', async () => {
    const day = shift(today(), -5);
    const s = await session(alice.id, { localDate: day });
    okOf(await call('update_past_set', { date: day, exercise: 'db-row', set: 1, reps: 12 }));
    expect((await stored(s.id)).sets[3].reps).toBe(12);
    await session(alice.id, { localDate: day });
    expect(errorOf(await call('update_past_set', { date: day, exercise: 'db-row', set: 1, reps: 10 }))).toMatch(/more than one session on .*sessionId/);
    expect(errorOf(await call('update_past_set', { date: shift(today(), -6), exercise: 'db-row', set: 1, reps: 10 }))).toBe('No such session.');
    expect(errorOf(await call('update_past_set', { exercise: 'db-row', set: 1, reps: 10 }))).toMatch(/either sessionId/);
  });

  it('someone else’s, a tombstoned, an unfinished and a 31-day-old session all answer No such session and change nothing', async () => {
    const others = await session(bob.id);
    const gone = await session(alice.id, { deletedAt: new Date().toISOString() });
    const open = await session(alice.id, { endedAt: null });
    const old = await session(alice.id, { localDate: shift(today(), -31) });
    for (const s of [others, gone, open, old]) {
      const before = await stored(s.id);
      for (const [tool, extra] of [
        ['add_past_set', { reps: 8 }],
        ['update_past_set', { set: 1, reps: 8 }],
        ['remove_past_set', { set: 1, confirm: true }],
      ] as const) {
        expect(errorOf(await call(tool, { sessionId: s.documentId, exercise: 'barbell-bench-press', ...extra }))).toBe('No such session.');
      }
      expect(await stored(s.id)).toEqual(before);
    }
  });

  it('gym at read or none: the off answer, nothing changed; the gym connector doesn’t serve the tools', async () => {
    const s = await session(alice.id);
    const before = await stored(s.id);
    for (const level of ['read', 'none']) {
      const { raw } = await issueGrant(alice, { gym: level });
      expect(errorOf(await call('add_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', reps: 8 }, raw))).toBe(offWrite('gym'));
    }
    expect(await stored(s.id)).toEqual(before);
    // Only tools marked `connector: 'gym'` are on the gym connector (mcp-one-connector.md §7)
    for (const tool of gymEditTools()) expect(tool).not.toHaveProperty('connector');
  });
});

describe('idempotency, change log, sync', () => {
  it('the same clientId twice writes once and answers saved; another user’s clientId is refused', async () => {
    const s = await session(alice.id);
    const clientId = randomUUID();
    const args = { clientId, sessionId: s.documentId, exercise: 'barbell-bench-press', reps: 6 };
    okOf(await callTool(token, 'add_past_set', args));
    const again = okOf(await callTool(token, 'add_past_set', args));
    expect(again).toMatchObject({ status: 'saved', say: 'Already saved.' });
    expect(bench((await stored(s.id)).sets)).toHaveLength(4);
    const rows = await q(CHANGE).findMany({ where: { entryClientId: clientId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'workout_set', tool: 'add_past_set', entryDocumentId: s.documentId });
    expect(rows[0].snapshot.sets).toHaveLength(4);
    // Bob's grant can't reuse it, on his own session or hers
    const bobs = await session(bob.id);
    const { raw } = await issueGrant(bob, { gym: 'write' });
    expect(errorOf(await callTool(raw, 'add_past_set', { ...args, sessionId: bobs.documentId }))).toBe('That clientId was already used. Send a new one; nothing was saved.');
    expect(bench((await stored(bobs.id)).sets)).toHaveLength(3);
  });

  it('updatedAt moves and the app’s own read returns the new sets; the change log doesn’t list it to apps yet', async () => {
    const s = await session(alice.id);
    okOf(await call('update_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', set: 2, weight: 40 }));
    const after = await stored(s.id);
    expect(new Date(after.updatedAt).getTime()).toBeGreaterThan(new Date(s.updatedAt).getTime());
    const res = await request().get(`/api/workout-sessions/${s.documentId}`).set(as(alice.token));
    expect(res.status).toBe(200);
    expect(res.body.data.sets[2]).toMatchObject({ setIndex: 2, weight: 40 });
    const listed = await request().get('/api/me/claude-changes?include=gym,water,recipes,pushup_rung').set(as(alice.token));
    expect(listed.status).toBe(200);
    expect(listed.body.changes.map((c: { tool: string }) => c.tool)).not.toContain('update_past_set');
  });

  it('list_workouts returns each session’s sessionId', async () => {
    const s = await session(alice.id, { localDate: shift(today(), -9) });
    const out = okOf(await callTool(token, 'list_workouts', { from: shift(today(), -9), to: shift(today(), -9) }));
    expect(out.sessions.map((x: { sessionId: string }) => x.sessionId)).toEqual([s.documentId]);
  });
});

it('the dumbbell halving never touches a set added here: it ran once, and its marker stops a rerun', async () => {
  const marker = () => getStrapi().store({ type: 'core', name: 'nokaru', key: 'dumbbell-halving-migration' });
  await marker().delete({});
  const day = shift(today(), -3);
  // A two-dumbbell lift in a session from before the cutoff passed below
  const s = await session(alice.id, { localDate: day }, [set('db-shoulder-press', 0, 11), set('db-shoulder-press', 1, 11)]);
  const cutoff = new Date(Date.now() - 3600_000).toISOString();
  expect(await halveTwoDumbbellWeights(getStrapi(), new Date(), cutoff)).toMatchObject({ ran: true });
  expect((await stored(s.id)).sets.map((x) => x.weight)).toEqual([5.5, 5.5]);
  okOf(await call('add_past_set', { sessionId: s.documentId, exercise: 'db-shoulder-press', set: 1, reps: 8, weight: 6 }));
  expect(await halveTwoDumbbellWeights(getStrapi(), new Date(), cutoff)).toEqual({ ran: false, reason: 'already_done' });
  expect((await stored(s.id)).sets.map((x) => x.weight)).toEqual([6, 5.5, 5.5]);
});

// Follow-ups from QA 3 and Security on #826: the clientId guards one at a time (M7, M8), the heart
// rate in answers (M9), and an edit racing the app's heart-rate patch on the same session
describe('follow-ups from #826', () => {
  it('M7: the same user reusing a clientId on another session is refused, nothing written there', async () => {
    const first = await session(alice.id);
    const second = await session(alice.id);
    const clientId = randomUUID();
    okOf(await callTool(token, 'add_past_set', { clientId, sessionId: first.documentId, exercise: 'barbell-bench-press', reps: 6 }));
    expect(errorOf(await callTool(token, 'add_past_set', { clientId, sessionId: second.documentId, exercise: 'barbell-bench-press', reps: 6 }))).toBe('That clientId was already used. Send a new one; nothing was saved.');
    expect(bench((await stored(second.id)).sets)).toHaveLength(3);
  });

  it('M8: another grant of the same user reusing a clientId is refused, nothing written', async () => {
    const s = await session(alice.id);
    const other = (await issueGrant(alice, { gym: 'write' })).raw;
    const clientId = randomUUID();
    okOf(await callTool(token, 'add_past_set', { clientId, sessionId: s.documentId, exercise: 'barbell-bench-press', reps: 6 }));
    expect(errorOf(await callTool(other, 'add_past_set', { clientId, sessionId: s.documentId, exercise: 'barbell-bench-press', reps: 6 }))).toBe('That clientId was already used. Send a new one; nothing was saved.');
    expect(bench((await stored(s.id)).sets)).toHaveLength(4);
  });

  it('M9: an answer carries heart rate only with Health Connect shared; the stored heart rate is kept either way', async () => {
    const s = await session(alice.id);
    const without = okOf(await call('update_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', set: 2, reps: 10 }));
    expect(without.exercise.sets.map((x: { hr: unknown }) => x.hr)).toEqual([null, null, null]);
    expect((await stored(s.id)).sets[1].hr).toEqual({ avg: 101, max: 121, recoveryDrop: 13 });
    const g = await issueGrant(alice, { gym: 'write', health_connect: 'read' });
    await q('plugin::end-users-mcp.mcp-grant').update({ where: { id: g.grantId }, data: { includeHealthConnect: true } });
    const shared = okOf(await call('update_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', set: 2, reps: 11 }, g.raw));
    expect(shared.exercise.sets[1].hr).toEqual({ avg: 101, max: 121, recoveryDrop: 13 });
  });

  describe('racing the app on one session (Security on #826), with only the database lock', () => {
    beforeAll(() => inProcessLocks(false));
    afterAll(() => inProcessLocks(true));

    it('an edit and the app’s heart-rate patch to the same set both land, in either order', async () => {
      for (let i = 0; i < 4; i += 1) {
        const s = await session(alice.id);
        const hr = { avg: 110 + i, max: 130 + i, recoveryDrop: 20 };
        const [edit, patch] = await Promise.all([
          call('update_past_set', { sessionId: s.documentId, exercise: 'barbell-bench-press', set: 2, reps: 12 }),
          request().put(`/api/workout-sessions/${s.documentId}`).set(as(alice.token)).send({ data: { setHeartRates: [{ exerciseId: 'chest-press', setIndex: 2, hr }] } }),
        ]);
        okOf(edit);
        expect(patch.status).toBe(200);
        expect((await stored(s.id)).sets[2]).toMatchObject({ setIndex: 2, reps: 12, hr });
      }
    });
  });
});
