/** Saved-meal use for "My usuals": useCount and lastUsedAt, server-owned (docs/contracts/sync.md). */
import { SavedMeal } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const meal = TYPES.find((t) => t.name === 'meal-entry')!;
const saved = TYPES.find((t) => t.name === 'saved-meal')!;
const SAVED = 'api::saved-meal.saved-meal';

let A: { token: string; documentId: string };
let B: { token: string; documentId: string };

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

type Row = { useCount: number | null; lastUsedAt: string | null; updatedAt: string };
const newSaved = async (token = A.token) => (await request().post(saved.path).set(as(token)).send({ data: saved.input() })).body.data as { documentId: string } & Row;
const row = async (documentId: string) => (await getStrapi().db.query(SAVED).findOne({ where: { documentId } })) as Row;
const log = (savedMeal: string, over: Record<string, unknown> = {}, token = A.token) =>
  request()
    .post(meal.path)
    .set(as(token))
    .send({ data: { ...meal.input(), source: 'saved', savedMeal, ...over } });

describe('a meal logged from your own saved meal counts a use', () => {
  it('starts at 0 and null; each log adds 1, sets lastUsedAt and moves updatedAt', async () => {
    const s = await newSaved();
    expect(s).toMatchObject({ useCount: 0, lastUsedAt: null });

    const before = Date.now();
    expect((await log(s.documentId)).status).toBe(201);
    const once = await row(s.documentId);
    expect(once.useCount).toBe(1);
    expect(new Date(once.lastUsedAt!).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(new Date(once.updatedAt).getTime()).toBeGreaterThan(new Date(s.updatedAt).getTime());

    await log(s.documentId);
    const read = await request().get(`${saved.path}/${s.documentId}`).set(as(A.token));
    expect(read.body.data.useCount).toBe(2);
    expect(SavedMeal.parse(read.body.data)).toMatchObject({ useCount: 2 });
  });

  it('concurrent logs are all counted', async () => {
    const s = await newSaved();
    const results = await Promise.all(Array.from({ length: 6 }, () => log(s.documentId)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect((await row(s.documentId)).useCount).toBe(6);
  });

  it('the next pull carries it (the keyset cursor sees the moved updatedAt)', async () => {
    const s = await newSaved();
    const cursor = s.updatedAt;
    await log(s.documentId);
    const pull = await request().get(saved.path).set(as(A.token)).query({ 'filters[updatedAt][$gt]': cursor, 'pagination[pageSize]': 200 });
    expect(pull.body.data.find((x: { documentId: string }) => x.documentId === s.documentId)).toMatchObject({ useCount: 1 });
  });
});

describe('nothing else counts', () => {
  it("another user's saved meal: unchanged, and the entry is stored as sent", async () => {
    const theirs = await newSaved(B.token);
    const res = await log(theirs.documentId);
    expect(res.status).toBe(201);
    expect(res.body.data.savedMeal).toBe(theirs.documentId);
    expect(await row(theirs.documentId)).toMatchObject({ useCount: 0, lastUsedAt: null, updatedAt: theirs.updatedAt });
  });

  it('a tombstoned or dangling id', async () => {
    const s = await newSaved();
    await request().put(`${saved.path}/${s.documentId}`).set(as(A.token)).send({ data: { deletedAt: new Date().toISOString() } });
    const before = await row(s.documentId);
    expect((await log(s.documentId)).status).toBe(201);
    expect(await row(s.documentId)).toEqual(before);
    expect((await log('gone0000000000000000000z')).status).toBe(201);
  });

  it('another source naming it', async () => {
    const s = await newSaved();
    await log(s.documentId, { source: 'manual' });
    expect((await row(s.documentId)).useCount).toBe(0);
  });

  it('a duplicate clientId (409) counts nothing', async () => {
    const s = await newSaved();
    const clientId = uuid();
    expect((await log(s.documentId, { clientId })).status).toBe(201);
    expect((await log(s.documentId, { clientId })).status).toBe(409);
    expect((await row(s.documentId)).useCount).toBe(1);
  });

  it('meal-entry updates and tombstones never change it', async () => {
    const s = await newSaved();
    const entry = await request().post(meal.path).set(as(A.token)).send({ data: meal.input() });
    const path = `${meal.path}/${entry.body.data.documentId}`;
    await request().put(path).set(as(A.token)).send({ data: { source: 'saved', savedMeal: s.documentId } });
    expect((await row(s.documentId)).useCount).toBe(0);

    const logged = await log(s.documentId);
    await request().put(`${meal.path}/${logged.body.data.documentId}`).set(as(A.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect((await row(s.documentId)).useCount).toBe(1);
  });

  it('the client can never set them', async () => {
    const created = await request()
      .post(saved.path)
      .set(as(A.token))
      .send({ data: { ...saved.input(), useCount: 999, lastUsedAt: '2030-01-01T00:00:00.000Z' } });
    expect(created.body.data).toMatchObject({ useCount: 0, lastUsedAt: null });
    const updated = await request()
      .put(`${saved.path}/${created.body.data.documentId}`)
      .set(as(A.token))
      .send({ data: { useCount: 5, lastUsedAt: '2030-01-01T00:00:00.000Z', name: 'Renamed' } });
    expect(updated.body.data).toMatchObject({ name: 'Renamed', useCount: 0, lastUsedAt: null });
  });
});

it('the shared schema reads a row from before the fields (useCount null) as 0', () => {
  const old = { ...saved.input(), documentId: 'a'.repeat(24), deletedAt: null, updatedAt: '2026-11-28T13:00:00.000Z', useCount: null, lastUsedAt: null };
  expect(SavedMeal.parse(old)).toMatchObject({ useCount: 0, lastUsedAt: null });
  const { useCount: _u, lastUsedAt: _l, ...older } = old;
  expect(SavedMeal.parse(older)).toMatchObject({ useCount: 0, lastUsedAt: null });
});
