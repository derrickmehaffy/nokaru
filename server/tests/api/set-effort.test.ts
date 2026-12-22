/**
 * Set effort and tags on workout-sessions (gym.md "Set effort and tags", #950): stored and returned;
 * cleared on a warm-up and (effort) on a set that isn't done, never a 400; kept when a PUT's set
 * omits them, as an older app pushes; cleared with null. And on the connector: list_workouts answers
 * them, the next-session hint reads them, and add_past_set / update_past_set write them.
 */
import { randomUUID } from 'node:crypto';

import { TYPES } from '../helpers/fixtures';
import { callTool, errorOf, issueGrant, okOf, q, seedUser, shift, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';
import { localDateOf } from '../../src/shared/dates';

const session = TYPES.find((t) => t.name === 'workout-session')!;
const UID = 'api::workout-session.workout-session';
let u: McpUser;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  u = await seedUser('Effort Eli');
});
afterAll(async () => {
  await teardownStrapi();
});

const set = (setIndex: number, extra: Record<string, unknown> = {}) => ({ exerciseId: 'leg-press', swapId: null, setIndex, warmup: false, weight: 100, unit: 'lb', reps: 12, done: true, ...extra });
const create = (sets: unknown[], extra: Record<string, unknown> = {}) => request().post(session.path).set(as(u.token)).send({ data: { ...session.input(), sets, ...extra } });
const put = (id: string, data: Record<string, unknown>) => request().put(`${session.path}/${id}`).set(as(u.token)).send({ data });
const storedSets = async (documentId: string) => ((await getStrapi().db.query(UID).findOne({ where: { documentId } })) as { sets: Array<Record<string, unknown>> }).sets;

describe('the sync type', () => {
  it('effort and tag are stored and returned; a bad value is 400 and nothing is stored', async () => {
    const res = await create([set(0, { effort: 'easy' }), set(1, { effort: 'hard', tag: 'failure' }), set(2, { tag: 'drop', weight: 60 })]);
    expect(res.status).toBe(201);
    expect(res.body.data.sets.map((s: Record<string, unknown>) => [s.effort, s.tag])).toEqual([['easy', undefined], ['hard', 'failure'], [undefined, 'drop']]);
    const before = await getStrapi().db.query(UID).count({});
    expect((await create([set(0, { effort: 'rpe9' })])).status).toBe(400);
    expect((await create([set(0, { tag: 'warmup' })])).status).toBe(400);
    expect(await getStrapi().db.query(UID).count({})).toBe(before);
  });

  it('a warm-up carries neither and a set not done carries no effort: cleared, never refused, on create and PUT', async () => {
    const res = await create([set(0, { warmup: true, effort: 'hard', tag: 'drop' }), set(1, { done: false, reps: null, effort: 'ok', tag: 'failure' })]);
    expect(res.status).toBe(201);
    const id = res.body.data.documentId as string;
    const [warm, open] = await storedSets(id);
    expect(warm).not.toHaveProperty('effort');
    expect(warm).not.toHaveProperty('tag');
    expect(open).not.toHaveProperty('effort');
    expect(open).toMatchObject({ tag: 'failure' });
    // An older app echoes effort, and its user makes the set a warm-up
    expect((await put(id, { sets: [set(0, { warmup: true }), set(1, { warmup: true, effort: 'hard' })] })).status).toBe(200);
    expect((await storedSets(id)).map((s) => [s.effort, s.tag])).toEqual([[undefined, undefined], [undefined, undefined]]);
  });

  it('a PUT whose sets omit them keeps them (an older app); null clears them', async () => {
    const id = (await create([set(0, { effort: 'hard', tag: 'failure' }), set(1, { effort: 'easy' })])).body.data.documentId as string;
    expect((await put(id, { sets: [set(0, { reps: 11 }), set(1)] })).status).toBe(200);
    expect((await storedSets(id)).map((s) => [s.reps, s.effort, s.tag])).toEqual([[11, 'hard', 'failure'], [12, 'easy', undefined]]);
    expect((await put(id, { sets: [set(0, { effort: null, tag: null }), set(1)] })).status).toBe(200);
    const [first, second] = await storedSets(id);
    expect([first.effort ?? null, first.tag ?? null, second.effort]).toEqual([null, null, 'easy']);
  });
});

describe('the connector', () => {
  const today = () => localDateOf(new Date(), 'UTC');

  it('list_workouts answers effort and tag (null when none)', async () => {
    const w = await seedUser('Effort Wes');
    const make = (localDate: string, sets: unknown[], sequenceNo: number) =>
      q(UID).create({ data: { owner: w.id, clientId: randomUUID(), localDate, startedAt: new Date(`${localDate}T17:00:00.000Z`), endedAt: new Date(`${localDate}T18:00:00.000Z`), sequenceNo, planWeek: 1, sets, cardio: [] } });
    await make(shift(today(), -3), [set(0), set(1), set(2, { effort: 'hard' }), set(3, { tag: 'drop', weight: 60, reps: 8 })], 1);
    const { raw } = await issueGrant(w, { gym: 'read' });
    const listed = okOf(await callTool(raw, 'list_workouts', { from: shift(today(), -3), to: today() }));
    const sets = listed.sessions[0].exercises[0].sets as Array<{ effort: string | null; tag: string | null }>;
    expect(sets.map((s) => [s.effort, s.tag])).toEqual([[null, null], [null, null], ['hard', null], [null, 'drop']]);
  });

  it('update_past_set sets and clears effort and tag; a warm-up or a set not done refuses effort; add_past_set takes them', async () => {
    const w = await seedUser('Effort Pia');
    const date = shift(today(), -2);
    const row = await q(UID).create({
      data: { owner: w.id, clientId: randomUUID(), localDate: date, startedAt: new Date(`${date}T17:00:00.000Z`), endedAt: new Date(`${date}T18:00:00.000Z`), sequenceNo: 1, planWeek: 1, sets: [set(0, { warmup: true, weight: 45 }), set(1), set(2, { done: false, reps: null })], cardio: [] },
    });
    const { raw } = await issueGrant(w, { gym: 'write' });
    const base = { sessionId: row.documentId, exercise: 'leg-press' };
    okOf(await callTool(raw, 'update_past_set', { ...base, clientId: randomUUID(), set: 1, effort: 'hard', tag: 'failure' }));
    expect((await storedSets(row.documentId))[1]).toMatchObject({ effort: 'hard', tag: 'failure', reps: 12 });
    okOf(await callTool(raw, 'update_past_set', { ...base, clientId: randomUUID(), set: 1, effort: null }));
    expect((await storedSets(row.documentId))[1]).not.toHaveProperty('effort');
    expect((await storedSets(row.documentId))[1]).toMatchObject({ tag: 'failure' });
    expect(errorOf(await callTool(raw, 'update_past_set', { ...base, clientId: randomUUID(), set: 1, warmup: true, effort: 'easy' }))).toMatch(/warm-up/);
    expect(errorOf(await callTool(raw, 'update_past_set', { ...base, clientId: randomUUID(), set: 2, effort: 'easy' }))).toMatch(/done set/);
    expect(errorOf(await callTool(raw, 'update_past_set', { ...base, clientId: randomUUID(), set: 1, effort: 'brutal' }))).toBeTruthy();
    // #1033: a drop set far below its neighbours is lighter by design, so it's saved without asking
    const drop = { ...base, reps: 8, weight: 60, unit: 'lb', effort: 'hard', tag: 'drop' };
    expect(okOf(await callTool(raw, 'add_past_set', { ...drop, clientId: randomUUID() })).status).not.toBe('needs_confirmation');
    const added = (await storedSets(row.documentId)).find((s) => s.weight === 60);
    expect(added).toMatchObject({ effort: 'hard', tag: 'drop', done: true });
    // …but the same weight untagged still asks (the stored drop set is never the reference: QA 3 on
    // #1045), and so does a tenfold slip on a drop set
    expect(okOf(await callTool(raw, 'add_past_set', { ...drop, tag: undefined, weight: 55, clientId: randomUUID() })).status).toBe('needs_confirmation');
    expect(okOf(await callTool(raw, 'add_past_set', { ...drop, weight: 10, clientId: randomUUID() })).status).toBe('needs_confirmation');
  });
});
