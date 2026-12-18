/**
 * More voice control through the connector (docs/contracts/mcp-voice-control.md §3–§10 "Each
 * tool"): start, end, skip, set the next weight, add and find a lift, on the main connector at
 * `gym: write`; the start request's endpoints; what the phone reads; the change rows, the audit and
 * the flag. The races are in mcp-voice-control-races.test.ts.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { OWNED_UIDS, deleteAccountData } from '../../src/lib/account-data';
import { LIVE_COMMAND, LIVE_START } from '../../src/lib/mcp-areas';
import { purgeLive } from '../../src/lib/mcp-live';
import { SLOTS } from '../../src/shared/gym/equipment';
import { EQUIPMENT_DATA } from '../../src/shared/gym/equipment-data';
import { EXERCISE_LIBRARY, catalogEntry } from '../../src/shared/gym/library';
import { voiceAddGated } from '../../src/shared/gym/live';
import { BOTH, callTool, errorOf, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { DIST_DIR } from '../helpers/env';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const CHANGE = 'api::mcp-change.mcp-change';
const GRANT = 'plugin::end-users-mcp.mcp-grant';
const ALL = ['finish', 'skip_lift', 'set_weight', 'add_lift'];

const PLAN_IDS = new Set(
  (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((s) => s.id)])
);
const ADDABLE = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string }>).map((c) => c.id).filter((id) => !(SLOTS as readonly string[]).includes(id) && !voiceAddGated(id) && !PLAN_IDS.has(id));

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

type Said = { say: string; status: string; current: { exerciseId: string; weight: number | null; warmup: boolean } | null; pendingOnPhone: number; undid?: string; setsLeft?: number };
const said = async (raw: string, name: string, args: Record<string, unknown> = {}) => okOf(await callTool(raw, name, args)) as Said;

const ref = (exerciseId: string, setIndex: number) => ({ exerciseId, setIndex });
/** Leg press (a warm-up done, 2 working sets at 60 lb) and chest press (2 at 25 lb). */
const snap = (over: Record<string, unknown> = {}) => ({
  sessionClientId: randomUUID(),
  openedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
  version: 0,
  units: 'lb',
  current: { exerciseId: 'leg-press', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 2, reps: 8, weight: 60 },
  next: { exerciseId: 'chest-press', sets: 2, reps: 10, weight: 25 },
  restEndsAt: null,
  queue: [ref('leg-press', 1), ref('leg-press', 2), ref('chest-press', 4), ref('chest-press', 5)],
  exercises: [
    {
      exerciseId: 'leg-press',
      sets: [
        { setIndex: 0, warmup: true, reps: 10, weight: 30, done: true },
        { setIndex: 1, warmup: false, reps: 8, weight: 60, done: false },
        { setIndex: 2, warmup: false, reps: 8, weight: 60, done: false },
      ],
    },
    {
      exerciseId: 'chest-press',
      sets: [
        { setIndex: 4, warmup: false, reps: 10, weight: 25, done: false },
        { setIndex: 5, warmup: false, reps: 10, weight: 25, done: false },
      ],
    },
  ],
  accepts: ALL,
  added: 0,
  ...over,
});

/** Every set of the default two lifts done. */
const ALL_DONE = snap().exercises.map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...x, done: true })) }));
const undoneLift = (exerciseId: string, flags: Record<string, true> = {}) => ({
  exerciseId,
  ...flags,
  sets: [
    { setIndex: 0, warmup: true, reps: 5, weight: 45, done: false },
    { setIndex: 1, warmup: false, reps: 5, weight: 95, done: false },
    { setIndex: 2, warmup: false, reps: 5, weight: 95, done: false },
    { setIndex: 3, warmup: false, reps: 5, weight: 95, done: false },
  ],
});

const put = (u: McpUser, body: unknown) => request().put('/api/me/live-session').set(as(u.token)).send(body as object);
const commandsOf = (u: McpUser) => q(LIVE_COMMAND).findMany({ where: { ownerId: u.id }, orderBy: { id: 'asc' } });
const pendingOf = async (u: McpUser, session: string) => (await request().get(`/api/me/live-commands?session=${session}&status=pending`).set(as(u.token))).body.commands as Array<Record<string, unknown>>;
const mark = (u: McpUser, clientId: string, body: Record<string, unknown>) => request().post(`/api/me/live-commands/${clientId}/result`).set(as(u.token)).send(body);

/** A user with a main-connector grant at gym write, and an open session. */
async function inWorkout(name: string, over: Record<string, unknown> = {}) {
  const u = await seedUser(name);
  const g = await issueGrant(u, { gym: 'write' }, BOTH);
  const s = snap(over);
  expect((await put(u, s)).status).toBe(200);
  return { u, g, s };
}

describe('an app that can’t apply a kind never gets one (§1)', () => {
  it.each([
    ['end_workout', { confirm: true }],
    ['skip_lift', { confirm: true }],
    ['set_next_weight', { weight: 70 }],
    ['add_lift', { exerciseId: ADDABLE[0] }],
  ])('%s without accepts answers update_app and stores nothing', async (tool, args) => {
    const { u, g } = await inWorkout(`Olga Oldapp ${tool}`, { accepts: undefined, queue: [], current: null });
    expect((await said(g.raw, tool, { clientId: randomUUID(), ...args })).status).toBe('update_app');
    expect(await commandsOf(u)).toHaveLength(0);
  });
});

describe('end_workout (§4)', () => {
  it('is refused while working sets are left, warm-ups aside; nothing stored', async () => {
    const { u, g } = await inWorkout('Elle Endearly');
    const a = await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true });
    expect(a.status).toBe('sets_left');
    expect(a.setsLeft).toBe(4);
    expect(a.say).toBe('You have 4 sets left. End the workout on your phone, or finish them first.');
    expect(await commandsOf(u)).toHaveLength(0);
  });

  it('skip every remaining lift, then end: still sets_left (QA 3 on #778)', async () => {
    const { u, g } = await inWorkout('Sid Skipall');
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    expect((await said(g.raw, 'workout_status')).status).toBe('all_done');
    const end = await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true });
    expect(end.status).toBe('sets_left');
    expect(end.setsLeft).toBe(4);
    expect((await commandsOf(u)).map((c) => c.kind)).toEqual(['skip_lift', 'skip_lift']);
  });

  it('a lift the phone holds out of the queue still counts (App 1 on #790): an added lift with undone working sets', async () => {
    const { u, g } = await inWorkout('Hal Heldlift', { queue: [], current: null, next: null, exercises: [...ALL_DONE, undoneLift(ADDABLE[0], { added: true })], added: 1 });
    const end = await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true });
    expect(end.status).toBe('sets_left');
    expect(end.setsLeft).toBe(3);
    expect(await commandsOf(u)).toHaveLength(0);
  });

  it('a lift the phone skipped or can’t set up doesn’t count', async () => {
    const { g } = await inWorkout('Sal Skipped', { queue: [], current: null, next: null, exercises: [...ALL_DONE, undoneLift(ADDABLE[0], { skipped: true }), undoneLift(ADDABLE[1], { notSetUp: true })] });
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).status).toBe('needs_confirmation');
  });

  it('a set a pending log_set ticks isn’t counted twice; its undo counts it again', async () => {
    const { g } = await inWorkout('Tia Ticked');
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 })).status).toBe('saved');
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true })).setsLeft).toBe(3);
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('saved');
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true })).setsLeft).toBe(4);
  });

  it('an added lift whose add has an undo doesn’t count', async () => {
    const { u, g, s } = await inWorkout('Una Unadd', { queue: [], current: null, next: null, exercises: ALL_DONE });
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: ADDABLE[7] })).status).toBe('saved');
    const [add] = await commandsOf(u);
    expect((await mark(u, add.clientId, { status: 'applied' })).status).toBe(200);
    // The phone applied it and holds the lift out of the queue
    expect((await put(u, { ...s, version: 1, exercises: [...ALL_DONE, undoneLift(ADDABLE[7], { added: true })], added: 1 })).status).toBe(200);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).setsLeft).toBe(3);
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).undid).toBe(add.clientId);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).status).toBe('needs_confirmation');
  });

  it.each([
    ['a working set', 1],
    ['only its warm-up', 0],
  ])('an undone add still counts once %s of the lift is done: the phone refuses that undo (App 1 on #793)', async (_what, doneIndex) => {
    const { u, g, s } = await inWorkout(`Dot Doneset ${doneIndex}`, { queue: [], current: null, next: null, exercises: ALL_DONE });
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: ADDABLE[11] })).status).toBe('saved');
    const [add] = await commandsOf(u);
    expect((await mark(u, add.clientId, { status: 'applied' })).status).toBe(200);
    const lift = undoneLift(ADDABLE[11], { added: true });
    lift.sets[doneIndex] = { ...lift.sets[doneIndex], done: true };
    expect((await put(u, { ...s, version: 1, exercises: [...ALL_DONE, lift], added: 1 })).status).toBe(200);
    const left = doneIndex === 0 ? 3 : 2;
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).undid).toBe(add.clientId);
    const end = await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true });
    expect(end.status).toBe('sets_left');
    expect(end.setsLeft).toBe(left);
  });

  it('a lift added again after an undone add counts (Security on #793)', async () => {
    const { u, g, s } = await inWorkout('Ria Readded', { queue: [], current: null, next: null, exercises: ALL_DONE });
    const id = ADDABLE[12];
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: id })).status).toBe('saved');
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('saved');
    for (const c of await commandsOf(u)) expect((await mark(u, c.clientId, { status: 'applied' })).status).toBe(200);
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: id })).status).toBe('saved');
    const again = (await commandsOf(u)).at(-1)!;
    expect((await mark(u, again.clientId, { status: 'applied' })).status).toBe(200);
    expect((await put(u, { ...s, version: 1, exercises: [...ALL_DONE, undoneLift(id, { added: true })], added: 1 })).status).toBe(200);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true })).setsLeft).toBe(3);
  });

  it('skips the phone applied still count after it stops listing the lifts (QA 3 on #793)', async () => {
    const { u, g, s } = await inWorkout('Ava Applied');
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    // Kept on the rows, never read by the phone
    expect((await commandsOf(u)).map((c) => c.skippedSets)).toEqual([[1, 2], [4, 5]]);
    const read = await pendingOf(u, s.sessionClientId);
    expect(read).toHaveLength(2);
    for (const c of read) expect(c).not.toHaveProperty('skippedSets');
    for (const c of await commandsOf(u)) expect((await mark(u, c.clientId, { status: 'applied' })).status).toBe(200);
    // The phone dropped both skipped slots from the snapshot
    expect((await put(u, { ...s, version: 1, current: null, next: null, queue: [], exercises: [] })).status).toBe(200);
    const end = await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true });
    expect(end.status).toBe('sets_left');
    expect(end.setsLeft).toBe(4);
  });

  it('an undone applied skip no longer counts its kept sets', async () => {
    const { u, g, s } = await inWorkout('Ugo Undoskip', { queue: [ref('leg-press', 1), ref('leg-press', 2)], next: null, exercises: [snap().exercises[0], ALL_DONE[1]] });
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [skip] = await commandsOf(u);
    expect((await mark(u, skip.clientId, { status: 'applied' })).status).toBe(200);
    expect((await put(u, { ...s, version: 1, current: null, next: null, queue: [], exercises: [ALL_DONE[1]] })).status).toBe(200);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).setsLeft).toBe(2);
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).undid).toBe(skip.clientId);
    const undo = (await commandsOf(u)).at(-1)!;
    expect((await mark(u, undo.clientId, { status: 'applied' })).status).toBe(200);
    // The phone put leg press back, then the user skipped it on the phone (a phone skip unlists the
    // slot): the undone voice skip's kept sets don't hold the end
    expect((await put(u, { ...s, version: 2, current: null, next: null, queue: [], exercises: [ALL_DONE[1]] })).status).toBe(200);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).status).toBe('needs_confirmation');
  });

  it('a skip the phone refused never counts its kept sets', async () => {
    const { u, g, s } = await inWorkout('Rhi Refusedskip');
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [skip] = await commandsOf(u);
    expect((await mark(u, skip.clientId, { status: 'refused', refusal: 'changed' })).status).toBe(200);
    // Counted once, from the snapshot
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true })).setsLeft).toBe(4);
    // Done on the phone since: the refused skip's kept sets don't hold the end
    expect((await put(u, { ...s, version: 1, current: null, next: null, queue: [], exercises: ALL_DONE })).status).toBe(200);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).status).toBe('needs_confirmation');
  });

  it('an Undo on the phone’s skip toast: the lift is back, counted once; once its sets are done, nothing is left', async () => {
    const { u, g, s } = await inWorkout('Tom Toastundo', { queue: [ref('leg-press', 1), ref('leg-press', 2)], next: null, exercises: [snap().exercises[0], ALL_DONE[1]] });
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [skip] = await commandsOf(u);
    expect((await mark(u, skip.clientId, { status: 'applied' })).status).toBe(200);
    // The phone undid it locally: leg press is back with its sets, which the server never hears about
    expect((await put(u, { ...s, version: 1, queue: [ref('leg-press', 1), ref('leg-press', 2)], exercises: [snap().exercises[0], ALL_DONE[1]] })).status).toBe(200);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).setsLeft).toBe(2);
    // Then done on the phone: the kept sets stop counting
    expect((await put(u, { ...s, version: 2, current: null, next: null, queue: [], exercises: ALL_DONE })).status).toBe(200);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).status).toBe('needs_confirmation');
  });

  it.each([
    ['re-picked as a swap, done', 'goblet-squat', true, 'needs_confirmation', undefined],
    ['re-picked as a swap, not done', 'goblet-squat', false, 'sets_left', 2],
    ['back as itself, done', 'leg-press', true, 'needs_confirmation', undefined],
  ])('a skipped slot listed again (%s) counts from the snapshot, not its kept sets (the PM and App 1 on #799)', async (_name, lift, done, status, left) => {
    const { u, g, s } = await inWorkout(`Sy Swapback ${lift} ${done}`, { queue: [ref('leg-press', 1), ref('leg-press', 2)], next: null, exercises: [snap().exercises[0], ALL_DONE[1]] });
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [skip] = await commandsOf(u);
    expect((await mark(u, skip.clientId, { status: 'applied' })).status).toBe(200);
    const back = { exerciseId: lift, sets: [5, 6].map((setIndex) => ({ setIndex, warmup: false, reps: 10, weight: 20, done })) };
    expect((await put(u, { ...s, version: 1, current: null, next: null, queue: done ? [] : [ref(lift, 5), ref(lift, 6)], exercises: [back, ALL_DONE[1]] })).status).toBe(200);
    const end = await said(g.raw, 'end_workout', { clientId: randomUUID() });
    expect(end.status).toBe(status);
    expect(end.setsLeft).toBe(left);
  });

  it('a slot still listed as skipped keeps its kept sets counted', async () => {
    const { u, g, s } = await inWorkout('Kai Keptskip', { queue: [ref('leg-press', 1), ref('leg-press', 2)], next: null, exercises: [snap().exercises[0], ALL_DONE[1]] });
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [skip] = await commandsOf(u);
    expect((await mark(u, skip.clientId, { status: 'applied' })).status).toBe(200);
    // Listed as skipped with its sets cleared (skipForSession): only the kept sets can count
    const flagged = { exerciseId: 'leg-press', skipped: true as const, sets: [] };
    expect((await put(u, { ...s, version: 1, current: null, next: null, queue: [], exercises: [flagged, ALL_DONE[1]] })).status).toBe(200);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).setsLeft).toBe(2);
  });

  it('kept sets keep any live set key up to 59, and at most 20 of them (Security and QA 3 on #799)', async () => {
    const keys = [10, 20, 25, 59];
    const lift = { exerciseId: 'leg-press', sets: keys.map((setIndex) => ({ setIndex, warmup: false, reps: 8, weight: 60, done: false })) };
    const { u, g, s } = await inWorkout('Lee Livekeys', { current: { exerciseId: 'leg-press', setIndex: 10, warmup: false, setNo: 1, setsInExercise: 4, reps: 8, weight: 60 }, next: null, queue: keys.map((k) => ref('leg-press', k)), exercises: [lift, ALL_DONE[1]] });
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [skip] = await commandsOf(u);
    expect(skip.skippedSets).toEqual(keys);
    expect((await mark(u, skip.clientId, { status: 'applied' })).status).toBe(200);
    expect((await put(u, { ...s, version: 1, current: null, next: null, queue: [], exercises: [ALL_DONE[1]] })).status).toBe(200);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).setsLeft).toBe(4);
    // A row holding more than one lift's worth counts 20 at most
    await q(LIVE_COMMAND).update({ where: { id: skip.id }, data: { skippedSets: Array.from({ length: 30 }, (_, i) => 10 + i) } });
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).setsLeft).toBe(20);
  });

  it('kept sets are bounded whole set indexes; anything else on the row is ignored', async () => {
    const { u, g, s } = await inWorkout('Bo Bounded', { queue: [ref('leg-press', 1), ref('leg-press', 2)], next: null, exercises: [snap().exercises[0], ALL_DONE[1]] });
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [skip] = await commandsOf(u);
    expect(skip.skippedSets).toEqual([1, 2]);
    await q(LIVE_COMMAND).update({ where: { id: skip.id }, data: { skippedSets: ['1', -1, 60, 1.5, null, { x: 1 }, 2] } });
    expect((await mark(u, skip.clientId, { status: 'applied' })).status).toBe(200);
    expect((await put(u, { ...s, version: 1, current: null, next: null, queue: [], exercises: [ALL_DONE[1]] })).status).toBe(200);
    // Only set 2 is a valid kept index
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).setsLeft).toBe(1);
    await q(LIVE_COMMAND).update({ where: { id: skip.id }, data: { skippedSets: { lift: 'leg-press' } } });
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID() })).status).toBe('needs_confirmation');
  });

  it('QA 1’s device pass: nine lifts skipped by voice, the six plan slots unlisted once applied, then end: 18 sets left (#792)', async () => {
    const plan = ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press'];
    const kept = [ADDABLE[13], ADDABLE[14], ADDABLE[15]];
    const lift = (exerciseId: string, warmup: boolean) => ({
      exerciseId,
      sets: [...(warmup ? [{ setIndex: 0, warmup: true, reps: 10, weight: 45, done: false }] : []), ...[10, 11].map((setIndex) => ({ setIndex, warmup: false, reps: 8, weight: 90, done: false }))],
    });
    const exercises = [...plan.map((id) => lift(id, true)), ...kept.map((id) => lift(id, false))];
    const queue = exercises.flatMap((e) => e.sets.map((x) => ref(e.exerciseId, x.setIndex)));
    const { u, g, s } = await inWorkout('Dev Devicepass', { current: { exerciseId: 'leg-press', setIndex: 0, warmup: true, setNo: 1, setsInExercise: 1, reps: 10, weight: 45 }, next: null, queue, exercises });
    for (let i = 0; i < 9; i++) expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const skips = await commandsOf(u);
    expect(skips.map((c) => c.expectedExercise)).toEqual([...plan, ...kept]);
    for (const c of skips) expect((await mark(u, c.clientId, { status: 'applied' })).status).toBe(200);
    // The phone unlists the skipped plan slots and keeps the kept lifts, flagged
    expect((await put(u, { ...s, version: 1, current: null, next: null, queue: [], exercises: kept.map((id) => ({ ...lift(id, false), skipped: true })) })).status).toBe(200);
    const end = await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true });
    expect(end.status).toBe('sets_left');
    expect(end.setsLeft).toBe(18);
    // And nothing claims every set is done (QA 1's (4))
    const more = await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true });
    expect(more.status).toBe('all_done');
    expect(more.say).toBe('There’s nothing left for me to log, but 18 sets are still open in the app (skipped or waiting there). Finish them or end the workout on your phone.');
    expect((await said(g.raw, 'workout_status')).say).toContain('18 sets are still open');
  });

  it('all_done says every set is done only when none is left', async () => {
    const { g } = await inWorkout('Al Alldone', { queue: [], current: null, next: null, exercises: ALL_DONE });
    expect((await said(g.raw, 'workout_status')).say).toBe('Every set is done. Finish the workout in the app.');
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 })).say).toBe('Every set is done. Finish the workout in the app.');
  });

  it('with no working set left: asked first, then finish; every later tool answers ended', async () => {
    const { u, g, s } = await inWorkout('Fin Finished', { queue: [], current: null, next: null, exercises: ALL_DONE });
    const ask = await said(g.raw, 'end_workout', { clientId: randomUUID() });
    expect(ask.status).toBe('needs_confirmation');
    expect(await commandsOf(u)).toHaveLength(0);
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    expect((await pendingOf(u, s.sessionClientId)).map((c) => c.kind)).toEqual(['finish']);
    for (const [tool, args] of [
      ['log_set', { reps: 8 }],
      ['do_later', {}],
      ['undo_last', {}],
      ['skip_lift', { confirm: true }],
      ['end_workout', { confirm: true }],
    ] as const) {
      const a = await said(g.raw, tool, { clientId: randomUUID(), ...args });
      expect(a.status).toBe('ended');
    }
    expect((await said(g.raw, 'workout_status')).status).toBe('ended');
    expect(await commandsOf(u)).toHaveLength(1);
  });
});

describe('a stale snapshot after the phone applied a command (QA 1 on #803)', () => {
  const setOf = (c: Record<string, unknown>) => `${String(c.exerciseId)}#${String(c.setIndex)}`;

  it('a 409 PUT leaves the old snapshot, but the next log_set still targets the next set, not the one the phone ticked', async () => {
    const { u, g, s } = await inWorkout('Sid Stalesnap', { version: 5 });
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, confirm: true })).status).toBe('saved');
    const [first] = await commandsOf(u);
    expect((await mark(u, first.clientId, { status: 'applied' })).status).toBe(200);
    // The phone's PUT carries an older version, so the server keeps the snapshot that shows the set undone
    const ticked = snap().exercises.map((e, i) => (i === 0 ? { ...e, sets: e.sets.map((x) => (x.setIndex === 1 ? { ...x, done: true } : x)) } : e));
    const stale = await put(u, { ...s, version: 4, queue: [ref('leg-press', 2), ref('chest-press', 4), ref('chest-press', 5)], exercises: ticked });
    expect(stale.status).toBe(409);
    // The held version, so the phone can resume at 6 (App 1 on #803)
    expect(stale.body.error.details).toEqual({ code: 'stale_snapshot', heldVersion: 5 });
    expect((await said(g.raw, 'workout_status')).current).toMatchObject({ exerciseId: 'leg-press', setNo: 2 });
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, confirm: true })).status).toBe('saved');
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 10, confirm: true })).status).toBe('saved');
    expect((await commandsOf(u)).map(setOf)).toEqual(['leg-press#1', 'leg-press#2', 'chest-press#4']);
    // And end_workout doesn't count the set the phone ticked
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true })).setsLeft).toBe(1);
  });

  it('a snapshot received after the result supersedes it: a set the user unticked on the phone is current again', async () => {
    const { u, g, s } = await inWorkout('Una Untick', { version: 5 });
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, confirm: true })).status).toBe('saved');
    const [first] = await commandsOf(u);
    expect((await mark(u, first.clientId, { status: 'applied' })).status).toBe(200);
    // Accepted, and it shows leg press set 1 undone again (unticked on the phone)
    await new Promise((r) => setTimeout(r, 5));
    expect((await put(u, { ...s, version: 7 })).status).toBe(200);
    expect((await said(g.raw, 'workout_status')).current).toMatchObject({ exerciseId: 'leg-press', setNo: 1 });
  });

  it('a set_done the phone refused (with its resultAt), then a 409: that set is still current (QA 3 on #805)', async () => {
    const { u, g, s } = await inWorkout('Ria Refusedthen409', { version: 5 });
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, confirm: true })).status).toBe('saved');
    const [first] = await commandsOf(u);
    expect((await mark(u, first.clientId, { status: 'refused', refusal: 'changed' })).status).toBe(200);
    expect((await commandsOf(u))[0].resultAt).toBeTruthy();
    expect((await put(u, { ...s, version: 4 })).status).toBe(409);
    expect((await said(g.raw, 'workout_status')).current).toMatchObject({ exerciseId: 'leg-press', setNo: 1 });
    expect((await said(g.raw, 'end_workout', { clientId: randomUUID(), confirm: true })).setsLeft).toBe(4);
  });

  it('skip_lift after a 409, on a lift with a tick the phone applied but the snapshot lacks: already_logged (QA 3 on #805)', async () => {
    const { u, g, s } = await inWorkout('Sam Skipafter409', { version: 5 });
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, confirm: true })).status).toBe('saved');
    const [first] = await commandsOf(u);
    expect((await mark(u, first.clientId, { status: 'applied' })).status).toBe(200);
    expect((await put(u, { ...s, version: 4 })).status).toBe(409);
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('already_logged');
    expect(await commandsOf(u)).toHaveLength(1);
  });

  it('a refused command is never replayed', async () => {
    const { u, g } = await inWorkout('Rex Refusedreplay', { version: 5 });
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, confirm: true })).status).toBe('saved');
    const [first] = await commandsOf(u);
    expect((await mark(u, first.clientId, { status: 'refused', refusal: 'changed' })).status).toBe(200);
    expect((await said(g.raw, 'workout_status')).current).toMatchObject({ exerciseId: 'leg-press', setNo: 1 });
  });
});

describe('skip_lift (§5)', () => {
  it('“next” names the next lift’s working sets, never its warm-up (QA 1 on #792)', async () => {
    const chest = {
      exerciseId: 'chest-press',
      sets: [
        { setIndex: 3, warmup: true, reps: 12, weight: 15, done: false },
        { setIndex: 4, warmup: false, reps: 10, weight: 25, done: false },
        { setIndex: 5, warmup: false, reps: 10, weight: 25, done: false },
      ],
    };
    const { g } = await inWorkout('Nel Nextworking', { queue: [ref('leg-press', 1), ref('leg-press', 2), ref('chest-press', 3), ref('chest-press', 4), ref('chest-press', 5)], exercises: [snap().exercises[0], chest] });
    const skip = await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true });
    expect(skip.status).toBe('saved');
    expect(skip.say).toContain('2 sets of 10 at 25');
    expect(skip.say).not.toContain('15');
    // do_later names it the same way
    const { g: h } = await inWorkout('Dee Dolaternext', { queue: [ref('leg-press', 1), ref('leg-press', 2), ref('chest-press', 3), ref('chest-press', 4), ref('chest-press', 5)], exercises: [snap().exercises[0], chest] });
    const later = await said(h.raw, 'do_later', { clientId: randomUUID() });
    expect(later.say).toContain('2 sets of 10 at 25');
    expect(later.say).not.toContain('15');
  });

  it('always asks first, then skips the current lift; undo_last brings it back', async () => {
    const { u, g, s } = await inWorkout('Skye Skipper');
    const ask = await said(g.raw, 'skip_lift', { clientId: randomUUID() });
    expect(ask.status).toBe('needs_confirmation');
    expect(ask.say).toBe('Skip leg press for today? It counts as skipped in your plan.');
    expect(await commandsOf(u)).toHaveLength(0);
    const done = await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true });
    expect(done.status).toBe('saved');
    expect(done.current?.exerciseId).toBe('chest-press');
    const [cmd] = await pendingOf(u, s.sessionClientId);
    expect(cmd).toMatchObject({ kind: 'skip_lift', expectedExercise: 'leg-press' });
    expect(cmd).not.toHaveProperty('addExercise');
    const undo = await said(g.raw, 'undo_last', { clientId: randomUUID() });
    expect(undo.status).toBe('saved');
    expect(undo.undid).toBe(cmd.clientId);
    expect(undo.current?.exerciseId).toBe('leg-press');
  });

  it('after a done working set: already_logged, nothing stored; after warm-ups only, fine', async () => {
    const done = snap().exercises.map((e) => (e.exerciseId === 'leg-press' ? { ...e, sets: e.sets.map((x) => (x.setIndex === 1 ? { ...x, done: true } : x)) } : e));
    const { u, g } = await inWorkout('Lou Logged', { exercises: done, queue: [ref('leg-press', 2), ref('chest-press', 4), ref('chest-press', 5)] });
    const a = await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true });
    expect(a.status).toBe('already_logged');
    expect(await commandsOf(u)).toHaveLength(0);
    // A set logged by voice and still pending counts too
    const { u: v, g: h } = await inWorkout('Pia Pendingset');
    expect((await said(h.raw, 'log_set', { clientId: randomUUID(), reps: 8 })).status).toBe('saved');
    expect((await said(h.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('already_logged');
    expect((await commandsOf(v)).map((c) => c.kind)).toEqual(['set_done']);
  });

  it('a lift outside the library is skipped on the phone', async () => {
    const user = { exerciseId: 'user', sets: [{ setIndex: 1, warmup: false, reps: 8, weight: 20, done: false }] };
    const { u, g } = await inWorkout('Uma Userlift', { exercises: [user], queue: [ref('user', 1)] });
    expect((await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('on_phone');
    expect((await said(g.raw, 'set_next_weight', { clientId: randomUUID(), weight: 22 })).status).toBe('on_phone');
    expect(await commandsOf(u)).toHaveLength(0);
  });
});

describe('set_next_weight (§6)', () => {
  it('asks about an unlikely weight, then changes the lift’s weight in the projection', async () => {
    const { u, g, s } = await inWorkout('Wes Weights');
    expect((await said(g.raw, 'set_next_weight', { clientId: randomUUID(), weight: 6 })).status).toBe('needs_confirmation');
    expect((await said(g.raw, 'set_next_weight', { clientId: randomUUID(), weight: 90 })).status).toBe('needs_confirmation');
    expect(await commandsOf(u)).toHaveLength(0);
    const a = await said(g.raw, 'set_next_weight', { clientId: randomUUID(), weight: 65 });
    expect(a.status).toBe('saved');
    expect(a.current?.weight).toBe(65);
    // A log_set with no weight takes it, and names the set_weight; a spoken weight doesn't
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 })).status).toBe('saved');
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 66 })).status).toBe('saved');
    const [weight, first, second] = await pendingOf(u, s.sessionClientId);
    expect(weight).toMatchObject({ kind: 'set_weight', expectedExercise: 'leg-press', weight: 65, unit: 'lb', reps: null, expectedSet: null });
    expect(first).toMatchObject({ kind: 'set_done', weight: 65, weightOf: weight.clientId });
    expect(second).not.toHaveProperty('weightOf');
  });

  it('a weight in the other unit is checked in the plan’s unit', async () => {
    const { g } = await inWorkout('Kai Kilos');
    expect((await said(g.raw, 'set_next_weight', { clientId: randomUUID(), weight: 30, unit: 'kg' })).status).toBe('saved');
  });
});

describe('add_lift and find_lift (§7)', () => {
  it('find_lift answers catalogue ids and names; the audit row carries no query', async () => {
    const { g } = await inWorkout('Fay Finder');
    const found = okOf(await callTool(g.raw, 'find_lift', { query: 'deadlift barbell' })) as { lifts: Array<{ exerciseId: string; name: string }> };
    expect(found.lifts[0]).toEqual({ exerciseId: 'barbell-deadlift', name: 'Deadlift (barbell)' });
    expect(errorOf(await callTool(g.raw, 'find_lift', { query: 'x'.repeat(61) }))).toBeTruthy();
    // Whatever the audit keeps of a read, it never holds the query
    const rows = (await q(AUDIT).findMany({ where: { grantId: g.grantId } })) as Array<Record<string, unknown>>;
    expect(JSON.stringify(rows)).not.toMatch(/deadlift/i);
  });

  it('refuses each case, storing nothing', async () => {
    const { u, g } = await inWorkout('Ada Addcheck', { exercises: [...snap().exercises, { exerciseId: ADDABLE[1], added: true, sets: [] }] });
    const add = (exerciseId: string) => said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId });
    expect((await add('not-a-lift')).status).toBe('unknown_lift');
    expect((await add('barbell-back-squat')).status).toBe('add_on_phone');
    expect((await add('barbell-deadlift')).status).toBe('add_on_phone');
    expect((await add(SLOTS[0])).status).toBe('already_added');
    expect((await add(ADDABLE[1])).status).toBe('already_added');
    expect(await commandsOf(u)).toHaveLength(0);
    expect((await add(ADDABLE[2])).status).toBe('saved');
    expect((await add(ADDABLE[2])).status).toBe('already_added');
    expect((await commandsOf(u)).map((c) => c.kind)).toEqual(['add_lift']);
  });

  it('pending adds count toward the cap of 8 (QA 3 on #778)', async () => {
    const { u, g } = await inWorkout('Max Maxadded', { added: 7 });
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: ADDABLE[3] })).status).toBe('saved');
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: ADDABLE[4] })).status).toBe('too_many_added');
    expect(await commandsOf(u)).toHaveLength(1);
  });

  it('add, undo, add again is accepted (QA 3 on #778)', async () => {
    const { u, g } = await inWorkout('Rae Readd');
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: ADDABLE[5] })).status).toBe('saved');
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('saved');
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: ADDABLE[5] })).status).toBe('saved');
    expect((await commandsOf(u)).map((c) => c.kind)).toEqual(['add_lift', 'undo', 'add_lift']);
  });

  it('undo_last after an add the phone refused falls back to the newest command it didn’t refuse (QA 3 on #778)', async () => {
    const { u, g } = await inWorkout('Ray Refusedadd');
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 })).status).toBe('saved');
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: ADDABLE[8] })).status).toBe('saved');
    const [set, add] = await commandsOf(u);
    expect((await mark(u, add.clientId, { status: 'refused', refusal: 'changed' })).status).toBe(200);
    const back = await said(g.raw, 'undo_last', { clientId: randomUUID() });
    expect(back.status).toBe('saved');
    expect(back.undid).toBe(set.clientId);
  });

  it('a lift skipped by voice is already in the workout, even once the phone drops it from the snapshot (QA 2 via QA 3)', async () => {
    const lift = ADDABLE[3];
    const current = { exerciseId: lift, setIndex: 1, warmup: false, setNo: 1, setsInExercise: 3, reps: 5, weight: 95 };
    const chest = snap().exercises[1];
    const at = (u: McpUser, s: { sessionClientId: string; openedAt: string }, version: number) =>
      put(u, snap({ sessionClientId: s.sessionClientId, openedAt: s.openedAt, version, current: { exerciseId: 'chest-press', setIndex: 4, warmup: false, setNo: 1, setsInExercise: 2, reps: 10, weight: 25 }, next: null, queue: [ref('chest-press', 4), ref('chest-press', 5)], exercises: [chest], added: 1 }));
    const start = { current, next: null, queue: [ref(lift, 1), ref(lift, 2), ref(lift, 3), ref('chest-press', 4)], exercises: [undoneLift(lift, { added: true }), chest], added: 1 };

    // Applied: the phone took the lift out and its snapshot no longer lists it
    const a = await inWorkout('Sky Skipped', start);
    expect((await said(a.g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [skip] = await commandsOf(a.u);
    expect((await mark(a.u, skip.clientId, { status: 'applied' })).status).toBe(200);
    expect((await at(a.u, a.s, 1)).status).toBe(200);
    expect((await said(a.g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: lift })).status).toBe('already_added');
    // Still pending counts too
    const b = await inWorkout('Pip Pendingskip', start);
    expect((await said(b.g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    expect((await at(b.u, b.s, 1)).status).toBe(200);
    expect((await said(b.g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: lift })).status).toBe('already_added');
    expect((await commandsOf(b.u)).map((c) => c.kind)).toEqual(['skip_lift']);

    // A skip that was undone took nothing out either (QA 3 on #873): the add goes ahead, and the
    // phone's un-skip never makes a second entry (mcp-voice-control.md §6)
    const d = await inWorkout('Uma Undoneskip', start);
    expect((await said(d.g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [undoneSkip] = await commandsOf(d.u);
    expect((await mark(d.u, undoneSkip.clientId, { status: 'applied' })).status).toBe(200);
    expect((await at(d.u, d.s, 1)).status).toBe(200);
    expect((await said(d.g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('saved');
    expect((await said(d.g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: lift })).status).toBe('saved');

    // A skip the phone refused took nothing out: the add goes ahead
    const c = await inWorkout('Rex Refusedskip', start);
    expect((await said(c.g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true })).status).toBe('saved');
    const [refused] = await commandsOf(c.u);
    expect((await mark(c.u, refused.clientId, { status: 'refused', refusal: 'changed' })).status).toBe(200);
    expect((await at(c.u, c.s, 1)).status).toBe(200);
    expect((await said(c.g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: lift })).status).toBe('saved');
  });

  it('a plan slot that is also a catalogue lift is already in the workout (QA 3 on #780)', async () => {
    // Leg press isn't in this session, so only the plan-slot rule can refuse it
    const chest = snap().exercises[1];
    const { u, g } = await inWorkout('Lex Legslot', { current: { exerciseId: 'chest-press', setIndex: 4, warmup: false, setNo: 1, setsInExercise: 2, reps: 10, weight: 25 }, next: null, queue: [ref('chest-press', 4), ref('chest-press', 5)], exercises: [chest] });
    expect((SLOTS as readonly string[]).includes('leg-press')).toBe(true);
    expect(voiceAddGated('leg-press')).toBe(false);
    expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: 'leg-press' })).status).toBe('already_added');
    expect(await commandsOf(u)).toHaveLength(0);
  });

  it.each([
    ['skip_lift', { confirm: true }],
    ['add_lift', {}],
  ])('undo_last never undoes a %s once the app stops listing that kind (QA 3 on #780)', async (tool, args) => {
    const { u, g, s } = await inWorkout(`Nia Noaccept ${tool}`);
    const extra = tool === 'add_lift' ? { exerciseId: ADDABLE[9] } : {};
    expect((await said(g.raw, tool, { clientId: randomUUID(), ...args, ...extra })).status).toBe('saved');
    expect((await put(u, { ...s, version: 1, accepts: ALL.filter((k) => k !== tool) })).status).toBe(200);
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('nothing_to_undo');
    expect((await commandsOf(u)).map((c) => c.kind)).toEqual([tool]);
  });

  it('a lift that needs rack safeties is added on the phone, even with no tier note (a fixture entry)', async () => {
    // Every safeties lift has a tier note today, so this pins the safeties half on its own
    const id = ADDABLE[10];
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the served (dist) copy, which add_lift reads
    const served = require(path.join(DIST_DIR, 'src/shared/gym/equipment-data')) as { EQUIPMENT_DATA: { requirements: Record<string, unknown> } };
    const copies = [served.EQUIPMENT_DATA.requirements, EQUIPMENT_DATA.requirements as unknown as Record<string, unknown>];
    const before = copies.map((r) => r[id]);
    for (const r of copies) r[id] = [['rack', { safeties: true }]];
    try {
      expect(catalogEntry(id)).not.toHaveProperty('tierNote');
      expect(voiceAddGated(id)).toBe(true);
      const { u, g } = await inWorkout('Ray Racksafe');
      expect((await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: id })).status).toBe('add_on_phone');
      expect(await commandsOf(u)).toHaveLength(0);
    } finally {
      copies.forEach((r, i) => (before[i] === undefined ? delete r[id] : (r[id] = before[i])));
    }
  });

  it('the phone reads add_lift with its lift only', async () => {
    const { u, g, s } = await inWorkout('Pat Phoneread');
    await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: ADDABLE[6] });
    const [cmd] = await pendingOf(u, s.sessionClientId);
    expect(cmd).toMatchObject({ kind: 'add_lift', addExercise: ADDABLE[6], expectedSet: null, weight: null, unit: null });
    expect(cmd).not.toHaveProperty('expectedExercise');
    expect(cmd).not.toHaveProperty('weightOf');
  });
});

describe('start_workout and the start request (§3)', () => {
  const getReq = (u: McpUser) => request().get('/api/me/live-start-request').set(as(u.token));
  const delReq = (u: McpUser, clientId: string) => request().delete(`/api/me/live-start-request?clientId=${clientId}`).set(as(u.token));

  it('stores one request the app reads; a repeat stores nothing more; a newer one replaces it', async () => {
    const u = await seedUser('Stan Startreq');
    const g = await issueGrant(u, { gym: 'write' }, BOTH);
    const first = randomUUID();
    const a = await said(g.raw, 'start_workout', { clientId: first });
    expect(a.status).toBe('requested');
    expect(a.say).toBe('Open Nokaru and tap Start. It’ll be ready for you.');
    const read = await getReq(u);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ clientId: first, kind: 'planned' });
    expect(Date.parse(read.body.expiresAt) - Date.parse(read.body.at)).toBe(30 * 60_000);
    expect((await said(g.raw, 'start_workout', { clientId: first })).status).toBe('requested');
    expect(await q(LIVE_START).count({ where: { ownerId: u.id } })).toBe(1);
    const second = randomUUID();
    await said(g.raw, 'start_workout', { clientId: second, repeat: true });
    expect((await getReq(u)).body).toMatchObject({ clientId: second, kind: 'repeat' });
    // A retry of the replaced request answers its first result and doesn't bring it back (QA 3)
    expect((await said(g.raw, 'start_workout', { clientId: first })).status).toBe('requested');
    expect((await getReq(u)).body.clientId).toBe(second);
    expect(await q(LIVE_START).count({ where: { ownerId: u.id } })).toBe(1);
    // No change row: it changes nothing stored (QA 3)
    expect(await q(CHANGE).count({ where: { owner: { id: u.id }, tool: 'start_workout' } })).toBe(0);
  });

  it('with a workout open: already_in_workout, nothing stored', async () => {
    const { u, g } = await inWorkout('Ines Inworkout');
    expect((await said(g.raw, 'start_workout', { clientId: randomUUID() })).status).toBe('already_in_workout');
    expect(await q(LIVE_START).count({ where: { ownerId: u.id } })).toBe(0);
  });

  it('opening a session clears it; a PUT of the same session doesn’t matter', async () => {
    const u = await seedUser('Ollie Opener');
    const g = await issueGrant(u, { gym: 'write' }, BOTH);
    await said(g.raw, 'start_workout', { clientId: randomUUID() });
    expect((await put(u, snap())).status).toBe(200);
    expect((await getReq(u)).status).toBe(404);
    expect(await q(LIVE_START).count({ where: { ownerId: u.id } })).toBe(0);
  });

  it('DELETE by clientId removes only that request (QA 3)', async () => {
    const u = await seedUser('Del Dismiss');
    const g = await issueGrant(u, { gym: 'write' }, BOTH);
    const old = randomUUID();
    await said(g.raw, 'start_workout', { clientId: old });
    const newer = randomUUID();
    await said(g.raw, 'start_workout', { clientId: newer });
    expect((await delReq(u, old)).status).toBe(204);
    expect((await getReq(u)).body.clientId).toBe(newer);
    expect((await delReq(u, newer)).status).toBe(204);
    expect((await getReq(u)).status).toBe(404);
    expect((await request().delete('/api/me/live-start-request').set(as(u.token))).status).toBe(400);
  });

  it('404 once its grant is revoked or lowered below gym write, or once expired (now >= expiresAt)', async () => {
    const u = await seedUser('Lowe Lowered');
    const g = await issueGrant(u, { gym: 'write' }, BOTH);
    await said(g.raw, 'start_workout', { clientId: randomUUID() });
    expect((await getReq(u)).status).toBe(200);
    await q(GRANT).update({ where: { id: g.grantId }, data: { areas: { gym: 'read' } } });
    expect((await getReq(u)).status).toBe(404);
    await q(GRANT).update({ where: { id: g.grantId }, data: { areas: { gym: 'write' } } });
    expect((await getReq(u)).status).toBe(200);
    await q(LIVE_START).updateMany({ where: { ownerId: u.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect((await getReq(u)).status).toBe(404);
  });

  it('another grant’s clientId is a conflict, for the same user or another (QA 3 on #780)', async () => {
    const u = await seedUser('Cid Clientid');
    const g = await issueGrant(u, { gym: 'write' }, BOTH);
    const id = randomUUID();
    expect((await said(g.raw, 'start_workout', { clientId: id })).status).toBe('requested');
    const mine = await issueGrant(u, { gym: 'write' }, BOTH);
    const other = await issueGrant(await seedUser('Oli Otherclient'), { gym: 'write' }, BOTH);
    for (const h of [mine, other]) expect(errorOf(await callTool(h.raw, 'start_workout', { clientId: id }))).toMatch(/already used/);
    expect(await q(LIVE_START).count({ where: { clientId: id } })).toBe(1);
  });

  it('purgeLive deletes expired start requests and keeps live ones (QA 3 on #780)', async () => {
    const [a, b] = [await seedUser('Pia Purged'), await seedUser('Kit Kept')];
    for (const who of [a, b]) await said((await issueGrant(who, { gym: 'write' }, BOTH)).raw, 'start_workout', { clientId: randomUUID() });
    await q(LIVE_START).updateMany({ where: { ownerId: a.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    await purgeLive(getStrapi());
    expect(await q(LIVE_START).count({ where: { ownerId: a.id } })).toBe(0);
    expect(await q(LIVE_START).count({ where: { ownerId: b.id } })).toBe(1);
  });

  it('the endpoints are app-only and owner-scoped', async () => {
    const u = await seedUser('Ann Apponly');
    const g = await issueGrant(u, { gym: 'write' }, BOTH);
    await said(g.raw, 'start_workout', { clientId: randomUUID() });
    expect((await request().get('/api/me/live-start-request').set(as(g.raw))).status).toBe(401);
    expect((await request().delete(`/api/me/live-start-request?clientId=${randomUUID()}`).set(as(g.raw))).status).toBe(401);
    const other = await seedUser('Oz Otheruser');
    expect((await getReq(other)).status).toBe(404);
  });

  it('account deletion removes it', async () => {
    expect(OWNED_UIDS).toContain(LIVE_START);
    const u = await seedUser('Dee Deleteme');
    const g = await issueGrant(u, { gym: 'write' }, BOTH);
    await said(g.raw, 'start_workout', { clientId: randomUUID() });
    await getStrapi().db.transaction(async ({ trx }: { trx: never }) => deleteAccountData(getStrapi(), u.id, trx));
    expect(await q(LIVE_START).count({ where: { ownerId: u.id } })).toBe(0);
  });
});

describe('change rows, audit, flag (§8, §9)', () => {
  it('one change row per command with the new tool names, and no values in the audit', async () => {
    const { u, g } = await inWorkout('Cass Changes');
    await said(g.raw, 'set_next_weight', { clientId: randomUUID(), weight: 65 });
    await said(g.raw, 'add_lift', { clientId: randomUUID(), exerciseId: ADDABLE[7] });
    await said(g.raw, 'skip_lift', { clientId: randomUUID(), confirm: true });
    const tools = ((await q(CHANGE).findMany({ where: { owner: { id: u.id }, type: 'gym' }, orderBy: { id: 'asc' } })) as Array<{ tool: string }>).map((r) => r.tool);
    expect(tools).toEqual(['set_next_weight', 'add_lift', 'skip_lift']);
    const audits = (await q(AUDIT).findMany({ where: { grantId: g.grantId } })) as Array<Record<string, unknown>>;
    const text = JSON.stringify(audits);
    expect(text).not.toMatch(/leg-press|chest-press/);
    expect(text).not.toContain(ADDABLE[7]);
  });

  it('app-config answers voiceControl: true', async () => {
    expect((await request().get('/api/app-config')).body.voiceControl).toBe(true);
  });
});
