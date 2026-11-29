import { TYPES, uuid } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const PATH = '/api/workout-sessions';
const gym = TYPES.find((t) => t.name === 'workout-session')!;
const set = { exerciseId: 'goblet-squat', setIndex: 0, warmup: false, weight: 35, unit: 'lb', reps: 10, done: true };

let A: { token: string; documentId: string };
let B: { token: string; documentId: string };
let pending: { token: string; documentId: string };

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
  pending = await createUser({ role: 'Pending' });
});

afterAll(async () => {
  await teardownStrapi();
});

const issuePaths = (body: { error?: { details?: { issues?: Array<{ path: PropertyKey[] }> } } }) =>
  (body.error?.details?.issues ?? []).map((i) => i.path.join('.'));

it('a Member creates a session; the answer has every field', async () => {
  const input = gym.input();
  const res = await request().post(PATH).set(as(A.token)).send({ data: input });
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ ...input, deletedAt: null });
  expect(res.body.data.documentId).toEqual(expect.any(String));
  expect(res.body.data).not.toHaveProperty('owner');
});

it('Pending and anonymous callers get 403, and nothing is stored', async () => {
  const before = await getStrapi().db.query('api::workout-session.workout-session').count();
  expect((await request().post(PATH).set(as(pending.token)).send({ data: gym.input() })).status).toBe(403);
  expect((await request().get(PATH).set(as(pending.token))).status).toBe(403);
  expect((await request().post(PATH).send({ data: gym.input() })).status).toBe(403);
  expect(await getStrapi().db.query('api::workout-session.workout-session').count()).toBe(before);
});

it('a PUT replaces sets and cardio as a whole', async () => {
  const created = await request()
    .post(PATH)
    .set(as(A.token))
    .send({ data: { ...gym.input(), sets: [set, { ...set, setIndex: 1 }, { ...set, setIndex: 2 }] } });
  const id = created.body.data.documentId as string;

  const res = await request()
    .put(`${PATH}/${id}`)
    .set(as(A.token))
    .send({ data: { sets: [{ ...set, exerciseId: 'leg-press', weight: 90 }], cardio: [] } });
  expect(res.status).toBe(200);
  expect(res.body.data.sets).toEqual([{ ...set, exerciseId: 'leg-press', weight: 90 }]);
  expect(res.body.data.cardio).toEqual([]);

  // Fields the PUT left out are unchanged
  const notes = await request().put(`${PATH}/${id}`).set(as(A.token)).send({ data: { notes: 'Felt strong' } });
  expect(notes.body.data).toMatchObject({ notes: 'Felt strong', sets: [{ exerciseId: 'leg-press' }], sequenceNo: 1 });
});

it.each<[string, Record<string, unknown>, string]>([
  ['61 sets', { sets: Array.from({ length: 61 }, (_, i) => ({ ...set, setIndex: i % 10 })) }, 'sets'],
  ['5 cardio blocks', { cardio: Array.from({ length: 5 }, () => ({ kind: 'warmup', minutes: 5 })) }, 'cardio'],
  ['reps 51', { sets: [{ ...set, reps: 51 }] }, 'sets.0.reps'],
  ['negative weight', { sets: [{ ...set, weight: -5 }] }, 'sets.0.weight'],
  ['planWeek 13', { planWeek: 13 }, 'planWeek'],
  ['notes over 500', { notes: 'x'.repeat(501) }, 'notes'],
  ['10,000 sets', { sets: Array.from({ length: 10_000 }, () => set) }, 'sets'],
])('%s → 400 with issues[]', async (_label, patch, path) => {
  const res = await request().post(PATH).set(as(A.token)).send({ data: { ...gym.input(), ...patch } });
  expect(res.status).toBe(400);
  expect(res.body.error.name).toBe('ValidationError');
  expect(issuePaths(res.body)).toContain(path);
});

it('a PUT over the caps is refused too, and the row is unchanged', async () => {
  const created = await request().post(PATH).set(as(A.token)).send({ data: gym.input() });
  const id = created.body.data.documentId as string;
  const res = await request()
    .put(`${PATH}/${id}`)
    .set(as(A.token))
    .send({ data: { sets: Array.from({ length: 61 }, () => set) } });
  expect(res.status).toBe(400);
  const got = await request().get(`${PATH}/${id}`).set(as(A.token));
  expect(got.body.data.sets).toHaveLength(1);
});

it("an owner sent in the data is ignored: the row is the caller's", async () => {
  const res = await request()
    .post(PATH)
    .set(as(A.token))
    .send({ data: { ...gym.input(), owner: B.documentId } });
  expect(res.status).toBe(201);
  const id = res.body.data.documentId as string;
  expect((await request().get(`${PATH}/${id}`).set(as(B.token))).status).toBe(404);
  expect((await request().get(`${PATH}/${id}`).set(as(A.token))).status).toBe(200);
});

it("B's list never shows A's sessions", async () => {
  const mine = await request().post(PATH).set(as(A.token)).send({ data: { ...gym.input(), clientId: uuid(), notes: 'only A' } });
  expect(mine.status).toBe(201);
  const list = await request().get(PATH).set(as(B.token)).query({ pagination: { start: 0, limit: 200 } });
  expect(list.status).toBe(200);
  expect(list.body.data.map((s: { documentId: string }) => s.documentId)).not.toContain(mine.body.data.documentId);
});
