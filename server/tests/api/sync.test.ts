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

  // Byte for byte the answer B gets for a duplicate of B's own row: nothing about A's row
  const own = weights.input();
  await request().post(weights.path).set(as(B.token)).send({ data: own });
  const ownDup = await request().post(weights.path).set(as(B.token)).send({ data: own });
  expect(ownDup.status).toBe(409);
  expect(res.text).toBe(ownDup.text);

  // and B's clientId lookup finds nothing of A's
  const lookup = await request().get(weights.path).set(as(B.token)).query({ filters: { clientId: { $eq: data.clientId } } });
  expect(lookup.body.data).toEqual([]);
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

describe('compound pull cursor (updatedAt, documentId)', () => {
  /** The contract's pull query for a cursor, built as the app does (qs bracket syntax). */
  const pullQuery = (cursor: { updatedAt: string; documentId: string } | null, pageSize: number) => {
    const parts = ['sort[0]=updatedAt:asc', 'sort[1]=documentId:asc', `pagination[pageSize]=${pageSize}`];
    if (cursor) {
      const t = encodeURIComponent(cursor.updatedAt);
      parts.push(
        `filters[$or][0][updatedAt][$gt]=${t}`,
        `filters[$or][1][$and][0][updatedAt][$eq]=${t}`,
        `filters[$or][1][$and][1][documentId][$gt]=${encodeURIComponent(cursor.documentId)}`
      );
    }
    return parts.join('&');
  };

  it('3+ rows sharing an updatedAt across a pageSize=2 boundary all come through, once', async () => {
    const user = await createUser({ role: 'Member' });
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const r = await request().post(weights.path).set(as(user.token)).send({ data: weights.input() });
      ids.push(r.body.data.documentId);
    }
    // Four rows share one millisecond, as a burst of syncs can
    const tie = new Date('2026-11-28T12:00:00.000Z');
    await getStrapi()
      .db.query('api::weight-entry.weight-entry')
      .updateMany({ where: { documentId: { $in: ids.slice(0, 4) } }, data: { updatedAt: tie } });
    const tied = await getStrapi()
      .db.query('api::weight-entry.weight-entry')
      .count({ where: { documentId: { $in: ids }, updatedAt: tie } });
    expect(tied).toBe(4);

    const seen: string[] = [];
    let cursor: { updatedAt: string; documentId: string } | null = null;
    for (let page = 0; page < 10; page += 1) {
      const res = await request().get(`${weights.path}?${pullQuery(cursor, 2)}`).set(as(user.token));
      expect(res.status).toBe(200);
      const rows = res.body.data as Array<{ documentId: string; updatedAt: string }>;
      if (rows.length === 0) break;
      seen.push(...rows.map((r) => r.documentId));
      const last = rows[rows.length - 1];
      cursor = { updatedAt: last.updatedAt, documentId: last.documentId };
    }
    expect(seen.sort()).toEqual([...ids].sort());
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("the cursor's $or cannot reach another user's rows", async () => {
    const other = await createUser({ role: 'Member' });
    await request().post(weights.path).set(as(other.token)).send({ data: weights.input() });
    const res = await request()
      .get(`${weights.path}?${pullQuery({ updatedAt: '1970-01-01T00:00:00.000Z', documentId: '' }, 200)}`)
      .set(as(A.token));
    expect(res.status).toBe(200);
    const owners = await getStrapi()
      .db.query('api::weight-entry.weight-entry')
      .findMany({ where: { documentId: { $in: res.body.data.map((r: { documentId: string }) => r.documentId) } }, populate: ['owner'] });
    for (const row of owners) expect(row.owner.documentId).toBe(A.documentId);
  });
});
