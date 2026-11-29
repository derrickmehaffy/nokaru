import { TYPES, uuid } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

let A: { token: string; documentId: string };

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
});

afterAll(async () => {
  await teardownStrapi();
});

const weights = TYPES.find((t) => t.name === 'weight-entry')!;

describe.each(TYPES)('$name', ({ path, input }) => {
  it('duplicate clientId → 409, and the row is findable by clientId', async () => {
    const data = input();
    const first = await request().post(path).set(as(A.token)).send({ data });
    expect(first.status).toBe(201);
    const second = await request().post(path).set(as(A.token)).send({ data });
    expect(second.status).toBe(409);
    expect(second.body.error.name).toBe('ConflictError');

    const found = await request().get(path).set(as(A.token)).query({ filters: { clientId: { $eq: data.clientId } } });
    expect(found.body.data).toHaveLength(1);
    expect(found.body.data[0].documentId).toBe(first.body.data.documentId);
  });
});

it('parallel duplicate creates yield one row', async () => {
  const data = weights.input();
  const results = await Promise.all(
    Array.from({ length: 10 }, () => request().post(weights.path).set(as(A.token)).send({ data }))
  );
  const statuses = results.map((r) => r.status).sort();
  expect(statuses.filter((s) => s === 201)).toHaveLength(1);
  expect(statuses.filter((s) => s === 409)).toHaveLength(9);
  const rows = await getStrapi().db.query('api::weight-entry.weight-entry').findMany({ where: { clientId: data.clientId } });
  expect(rows).toHaveLength(1);
});

it("another user's clientId is still a 409 (clientId is globally unique) and leaks nothing", async () => {
  const B = await createUser({ role: 'Member' });
  const data = weights.input();
  await request().post(weights.path).set(as(A.token)).send({ data });
  const res = await request().post(weights.path).set(as(B.token)).send({ data });
  expect(res.status).toBe(409);
  expect(JSON.stringify(res.body)).not.toContain('90.9');
});

it('tombstone via PUT deletedAt appears in updatedAt-cursor pull', async () => {
  const created = await request().post(weights.path).set(as(A.token)).send({ data: weights.input() });
  const cursor = created.body.data.updatedAt;
  await new Promise((r) => setTimeout(r, 15));
  const deletedAt = new Date().toISOString();
  const del = await request()
    .put(`${weights.path}/${created.body.data.documentId}`)
    .set(as(A.token))
    .send({ data: { deletedAt } });
  expect(del.status).toBe(200);

  const pull = await request()
    .get(weights.path)
    .set(as(A.token))
    .query({ filters: { updatedAt: { $gt: cursor } }, sort: 'updatedAt:asc', pagination: { pageSize: 200 } });
  expect(pull.status).toBe(200);
  const row = pull.body.data.find((r: { documentId: string }) => r.documentId === created.body.data.documentId);
  expect(row).toBeDefined();
  expect(new Date(row.deletedAt).toISOString()).toBe(deletedAt);
});

it('pull returns rows with updatedAt > cursor sorted ascending, pageSize 200', async () => {
  const user = await createUser({ role: 'Member' });
  const made: string[] = [];
  for (let i = 0; i < 5; i += 1) {
    const r = await request().post(weights.path).set(as(user.token)).send({ data: { ...weights.input(), clientId: uuid() } });
    made.push(r.body.data.updatedAt);
    await new Promise((res) => setTimeout(res, 5));
  }
  const cursor = made[1];
  const pull = await request()
    .get(weights.path)
    .set(as(user.token))
    .query({ filters: { updatedAt: { $gt: cursor } }, sort: 'updatedAt:asc', pagination: { pageSize: 200 } });
  expect(pull.status).toBe(200);
  const stamps = pull.body.data.map((r: { updatedAt: string }) => r.updatedAt);
  expect(stamps).toEqual(made.slice(2));
  expect(pull.body.meta.pagination.pageSize).toBe(200);
});

it('Pending user cannot create (403)', async () => {
  const pending = await createUser({ role: 'Pending' });
  for (const { path, input } of TYPES) {
    const res = await request().post(path).set(as(pending.token)).send({ data: input() });
    expect(res.status).toBe(403);
  }
});

it('server-owned fields in the body are ignored or refused', async () => {
  const meal = TYPES.find((t) => t.name === 'meal-entry')!;
  const res = await request()
    .post(meal.path)
    .set(as(A.token))
    .send({ data: { ...meal.input(), estimateStatus: 'pending' } });
  expect([201, 400]).toContain(res.status);
  if (res.status === 201) expect(res.body.data.estimateStatus).toBe('done');
});
