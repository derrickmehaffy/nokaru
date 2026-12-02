/**
 * Eased sets on workout-sessions (docs/contracts/eased-sets.md §1, §2): stored and returned, cleared
 * on a warm-up (never a 400), kept when a PUT's set omits it (done or not, through a plain PUT and the
 * heart-rate patch, as older apps push), and cleared with false.
 */
import { TYPES } from '../helpers/fixtures';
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
