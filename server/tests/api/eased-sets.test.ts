/**
 * Eased sets on workout-sessions (docs/contracts/eased-sets.md §1, §2): stored and returned, cleared
 * on a warm-up (never a 400), kept when a PUT's set omits it (done or not, through a plain PUT and the
 * heart-rate patch, as older apps push), and cleared with false.
 */
import { TYPES } from '../helpers/fixtures';
import { callTool, issueGrant, okOf, rpc, seedUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const session = TYPES.find((t) => t.name === 'workout-session')!;
const UID = 'api::workout-session.workout-session';
let token: string;

beforeAll(async () => {
  await setupStrapi();
  token = (await createUser({ role: 'Member' })).token;
});
afterAll(async () => {
  await teardownStrapi();
});

const set = (setIndex: number, extra: Record<string, unknown> = {}) => ({ exerciseId: 'leg-press', swapId: null, setIndex, warmup: false, weight: 35, unit: 'kg', reps: 10, done: true, ...extra });
const create = (sets: unknown[]) => request().post(session.path).set(as(token)).send({ data: { ...session.input(), sets } });
const put = (id: string, data: Record<string, unknown>) => request().put(`${session.path}/${id}`).set(as(token)).send({ data });
const storedSets = async (documentId: string) => ((await getStrapi().db.query(UID).findOne({ where: { documentId } })) as { sets: Array<Record<string, unknown>> }).sets;

it('eased is stored and returned', async () => {
  const res = await create([set(0, { eased: true }), set(1)]);
  expect(res.status).toBe(201);
  expect(res.body.data.sets[0]).toMatchObject({ eased: true });
  expect(res.body.data.sets[1]).not.toHaveProperty('eased');
});

it('eased on a warm-up is cleared, never refused, on create and on a PUT', async () => {
  const res = await create([set(0, { warmup: true, eased: true }), set(1, { eased: true })]);
  expect(res.status).toBe(201);
  const id = res.body.data.documentId as string;
  expect((await storedSets(id))[0]).not.toHaveProperty('eased');
  expect((await storedSets(id))[1]).toMatchObject({ eased: true });
  // An older app echoes eased and its user marks that set as a warm-up
  const edit = await put(id, { sets: [set(0, { warmup: true }), set(1, { warmup: true, eased: true })] });
  expect(edit.status).toBe(200);
  expect((await storedSets(id)).map((s) => s.eased)).toEqual([undefined, undefined]);
});

it('a PUT whose sets omit eased keeps it, done or not, as an older app pushes; false clears it', async () => {
  const id = (await create([set(0, { eased: true }), set(1, { eased: true, done: false, reps: null })])).body.data.documentId as string;
  // Whole sets without eased (an older app's edit)
  expect((await put(id, { sets: [set(0, { reps: 9 }), set(1, { done: false, reps: null })] })).status).toBe(200);
  expect((await storedSets(id)).map((s) => [s.reps, s.eased])).toEqual([[9, true], [null, true]]);
  // An echoed eased is kept as is
  expect((await put(id, { sets: [set(0, { reps: 9, eased: true }), set(1, { done: false, reps: null })] })).status).toBe(200);
  expect((await storedSets(id))[0]).toMatchObject({ eased: true });
  // false clears it
  expect((await put(id, { sets: [set(0, { reps: 9, eased: false }), set(1, { done: false, reps: null })] })).status).toBe(200);
  expect((await storedSets(id)).map((s) => s.eased)).toEqual([false, true]);
});

it('the heart-rate patch keeps eased', async () => {
  const id = (await create([set(0, { eased: true })])).body.data.documentId as string;
  const res = await put(id, { setHeartRates: [{ exerciseId: 'leg-press', setIndex: 0, hr: { avg: 120, max: 140, recoveryDrop: null } }] });
  expect(res.status).toBe(200);
  expect((await storedSets(id))[0]).toMatchObject({ eased: true, hr: { avg: 120 } });
});

it('a session with a sore skip is stored', async () => {
  const res = await request().post(session.path).set(as(token)).send({ data: { ...session.input(), slots: [{ exerciseId: 'leg-press', outcome: 'skipped', reason: 'sore' }] } });
  expect(res.status).toBe(201);
  expect(res.body.data.slots).toEqual([expect.objectContaining({ outcome: 'skipped', reason: 'sore' })]);
});

describe('the connector (eased-sets.md §5)', () => {
  const day = (n: number) => `2026-07-${String(n).padStart(2, '0')}`;
  const lp = (setIndex: number, weight: number, reps: number, extra: Record<string, unknown> = {}) => set(setIndex, { weight, reps, ...extra });

  it('list_workouts shows eased on each set; the description says "lighter set" only', async () => {
    const u = await seedUser('Xan Sample');
    await request().post(session.path).set(as(u.token)).send({ data: { ...session.input(), localDate: day(1), sets: [lp(0, 35, 10, { eased: true }), lp(1, 50, 10)] } });
    const { raw } = await issueGrant(u, { gym: 'read' }, 'nokaru.read');
    const out = okOf(await callTool(raw, 'list_workouts', { from: day(1), to: day(1) })) as { sessions: Array<{ exercises: Array<{ sets: Array<{ weight: number; eased: boolean }> }> }> };
    expect(out.sessions[0].exercises[0].sets.map((x) => [x.weight, x.eased])).toEqual([[35, true], [50, false]]);
    // Security on #490: "lighter set" only; never sore, soreness, injury or recovery
    const tools = (await rpc(raw, 'tools/list')).result.tools as Array<{ name: string; description: string; outputSchema?: unknown }>;
    const listing = tools.find((t) => t.name === 'list_workouts')!;
    expect(listing.description).toContain('lighter set');
    const words = `${listing.description} ${JSON.stringify(listing.outputSchema ?? {})}`.replace(/recoveryDrop/g, '');
    expect(words).not.toMatch(/\bsore|injur|recover/i);
  });

  it('get_next_session’s hint comes from the last normal session, never the eased one', async () => {
    const u = await seedUser('Yan Sample');
    const post = (n: number, seq: number, sets: unknown[]) => request().post(session.path).set(as(u.token)).send({ data: { ...session.input(), localDate: day(n), startedAt: `${day(n)}T17:00:00.000Z`, sequenceNo: seq, planWeek: 1, sets, cardio: [] } });
    // Normal 50 x 12 on both sets, then an all-eased day at 35 x 8
    expect((await post(2, 1, [lp(0, 50, 12), lp(1, 50, 12)])).status).toBe(201);
    expect((await post(3, 2, [lp(0, 35, 8, { eased: true }), lp(1, 35, 8, { eased: true })])).status).toBe(201);
    const { raw } = await issueGrant(u, { gym: 'read' }, 'nokaru.read');
    const next = okOf(await callTool(raw, 'get_next_session', {})) as { exercises: Array<{ slot: string; hint: { type: string; nextWeight?: number } | null }> };
    expect(next.exercises.find((e) => e.slot === 'leg-press')?.hint).toMatchObject({ type: 'addWeight', nextWeight: 52.5 });
  });
});

it('the flag: easedSets: true', async () => {
  expect((await request().get('/api/app-config')).body.easedSets).toBe(true);
});
