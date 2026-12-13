/**
 * Kept lifts (docs/contracts/gym.md "Kept lifts", 1.9): per-user, synced, one live row per lift, at
 * most 20, read-only on the connector. The lifts come from the bundled catalogue, so these tests need
 * its content (Research's catalogue PR) on main.
 */
<<<<<<< HEAD
import { EXERCISE_LIBRARY, SLOTS } from '../../src/shared/gym';
=======
import { EXERCISE_LIBRARY } from '../../src/shared/gym';
>>>>>>> origin/main
import { MAX_KEPT_LIFTS } from '../../src/shared/schemas';
import { BOTH, callTool, issueGrant, okOf, seedUser } from '../helpers/mcp';
import { uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TEST_PASSWORD, as, createUser } from '../helpers/users';

const PATH = '/api/kept-lifts';
const KEPT = 'api::kept-lift.kept-lift';
<<<<<<< HEAD
/** Catalogue ids that aren't the plan's own, enough for the cap and one over. */
const LIFTS = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string; name: string }>).map((e) => e.id).filter((id) => !(SLOTS as readonly string[]).includes(id));
=======
/** Catalogue ids, enough for the cap and one over. */
const LIFTS = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string; name: string }>).map((e) => e.id);
>>>>>>> origin/main

type User = { token: string; documentId: string };
let A: User;
let B: User;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const input = (exerciseId: string, over: Record<string, unknown> = {}) => ({ clientId: uuid(), exerciseId, addedAt: new Date().toISOString(), ...over });
const create = (u: User, data: Record<string, unknown>) => request().post(PATH).set(as(u.token)).send({ data });
const put = (u: User, id: string, data: Record<string, unknown>) => request().put(`${PATH}/${id}`).set(as(u.token)).send({ data });
const liveCount = async (u: User) => getStrapi().db.query(KEPT).count({ where: { owner: { documentId: u.documentId }, deletedAt: null } });
const fresh = async () => (await createUser({ role: 'Member' })) as User;

it('the catalogue has enough lifts for these tests', () => {
  expect(LIFTS.length).toBeGreaterThan(MAX_KEPT_LIFTS);
});

describe('stored, pulled and tombstoned', () => {
  it('a Member keeps a lift; it reads back and pulls; a tombstone removes it from live', async () => {
    const res = await create(A, input(LIFTS[0]));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ exerciseId: LIFTS[0], deletedAt: null });
    const id = res.body.data.documentId as string;
    expect((await request().get(`${PATH}/${id}`).set(as(A.token))).status).toBe(200);
    const pull = await request().get(PATH).set(as(A.token)).query({ 'pagination[pageSize]': 200 });
    expect(pull.body.data.map((r: { documentId: string }) => r.documentId)).toContain(id);
    const gone = await put(A, id, { deletedAt: new Date().toISOString() });
    expect(gone.status).toBe(200);
    expect(gone.body.data.deletedAt).not.toBeNull();
  });

  it('exerciseId and addedAt are fixed at create: an update ignores them', async () => {
    const u = await fresh();
    const res = await create(u, input(LIFTS[1], { addedAt: '2026-12-01T10:00:00.000Z' }));
    const updated = await put(u, res.body.data.documentId, { exerciseId: LIFTS[2], addedAt: '2026-12-05T10:00:00.000Z' });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({ exerciseId: LIFTS[1] });
    expect(Date.parse(updated.body.data.addedAt)).toBe(Date.parse('2026-12-01T10:00:00.000Z'));
  });

  it('another user’s kept lift is 404; Pending and anonymous callers get 403', async () => {
    const res = await create(A, input(LIFTS[3]));
    expect((await request().get(`${PATH}/${res.body.data.documentId}`).set(as(B.token))).status).toBe(404);
    expect([403, 404]).toContain((await put(B, res.body.data.documentId, { deletedAt: new Date().toISOString() })).status);
    const pending = await createUser({ role: 'Pending' });
    expect((await create(pending, input(LIFTS[4]))).status).toBe(403);
    expect((await request().post(PATH).send({ data: input(LIFTS[4]) })).status).toBe(403);
  });
});

describe('refused (400), naming the field only', () => {
  it.each<[string, (lift: string) => Record<string, unknown>, string]>([
    ['an id outside the catalogue', () => input('not-a-library-lift'), 'exerciseId'],
<<<<<<< HEAD
    ['one of the plan’s own lifts (Security on #766)', () => input(SLOTS[0]), 'exerciseId'],
=======
>>>>>>> origin/main
    ['an addedAt more than 24 hours ahead', (lift) => input(lift, { addedAt: new Date(Date.now() + 26 * 3600_000).toISOString() }), 'addedAt'],
    ['no addedAt', (lift) => ({ clientId: uuid(), exerciseId: lift }), 'addedAt'],
  ])('%s', async (_label, data, field) => {
    const u = await fresh();
    const res = await create(u, data(LIFTS[5]));
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details.issues)).toContain(field);
    expect(JSON.stringify(res.body)).not.toContain('not-a-library-lift');
    expect(await liveCount(u)).toBe(0);
  });
});

describe('one live row per lift (sync.md natural key)', () => {
  it('a second live row for one lift is 409 already_exists with the existing row; after a tombstone it’s free', async () => {
    const u = await fresh();
    const first = await create(u, input(LIFTS[6]));
    const again = await create(u, input(LIFTS[6]));
    expect(again.status).toBe(409);
    expect(again.body.error.details).toEqual({ code: 'already_exists', field: 'exerciseId', documentId: first.body.data.documentId, clientId: first.body.data.clientId });
    await put(u, first.body.data.documentId, { deletedAt: new Date().toISOString() });
    expect((await create(u, input(LIFTS[6]))).status).toBe(201);
  });

  it('a revive onto a live lift is 409; a revive of a free one is 200', async () => {
    const u = await fresh();
    const old = await create(u, input(LIFTS[7]));
    await put(u, old.body.data.documentId, { deletedAt: new Date().toISOString() });
    const live = await create(u, input(LIFTS[7]));
    const revive = await put(u, old.body.data.documentId, { deletedAt: null });
    expect(revive.status).toBe(409);
    expect(revive.body.error.details).toMatchObject({ code: 'already_exists', field: 'exerciseId', documentId: live.body.data.documentId });
    await put(u, live.body.data.documentId, { deletedAt: new Date().toISOString() });
    expect((await put(u, old.body.data.documentId, { deletedAt: null })).status).toBe(200);
  });

  it('another user may keep the same lift', async () => {
    const one = await fresh();
    const two = await fresh();
    expect((await create(one, input(LIFTS[8]))).status).toBe(201);
    expect((await create(two, input(LIFTS[8]))).status).toBe(201);
  });
});

describe(`at most ${MAX_KEPT_LIFTS} live rows`, () => {
  it(`${MAX_KEPT_LIFTS} are kept; the next is 400 too_many_kept_lifts; a tombstone frees a place`, async () => {
    const u = await fresh();
    const made = [];
    for (let i = 0; i < MAX_KEPT_LIFTS; i++) made.push((await create(u, input(LIFTS[i]))).body.data.documentId as string);
    const over = await create(u, input(LIFTS[MAX_KEPT_LIFTS]));
    expect(over.status).toBe(400);
    expect(over.body.error.details.code).toBe('too_many_kept_lifts');
    expect(await liveCount(u)).toBe(MAX_KEPT_LIFTS);
    await put(u, made[0], { deletedAt: new Date().toISOString() });
    expect((await create(u, input(LIFTS[MAX_KEPT_LIFTS]))).status).toBe(201);
  });

  it('a revive past the cap is 400 too_many_kept_lifts; tombstones always work', async () => {
    const u = await fresh();
    const old = await create(u, input(LIFTS[MAX_KEPT_LIFTS]));
    await put(u, old.body.data.documentId, { deletedAt: new Date().toISOString() });
    for (let i = 0; i < MAX_KEPT_LIFTS; i++) expect((await create(u, input(LIFTS[i]))).status).toBe(201);
    const revive = await put(u, old.body.data.documentId, { deletedAt: null });
    expect(revive.status).toBe(400);
    expect(revive.body.error.details.code).toBe('too_many_kept_lifts');
  });
});

<<<<<<< HEAD
describe('the owner (Security on #766)', () => {
  it('a create that adds a live row with no owner is refused, never let through unchecked', async () => {
    const docs = getStrapi().documents(KEPT as never);
    await expect(docs.create({ data: { clientId: uuid(), exerciseId: LIFTS[13], addedAt: new Date().toISOString() } } as never)).rejects.toThrow();
    await expect(docs.create({ data: { clientId: uuid(), exerciseId: LIFTS[13], addedAt: new Date().toISOString(), owner: 'no-such-user' } } as never)).rejects.toThrow();
    expect(await getStrapi().db.query(KEPT).count({ where: { exerciseId: LIFTS[13] } })).toBe(0);
  });
});

=======
>>>>>>> origin/main
describe('account data', () => {
  it('deleting the account removes the kept lifts', async () => {
    const u = await fresh();
    await create(u, input(LIFTS[9]));
    expect(await liveCount(u)).toBe(1);
    expect((await request().delete('/api/me').set(as(u.token)).send({ password: TEST_PASSWORD })).status).toBeLessThan(300);
    expect(await getStrapi().db.query(KEPT).count({ where: { owner: { documentId: u.documentId } } })).toBe(0);
  });
});

describe('the connector (get_gym, gym area, read-only)', () => {
  const callGetGym = async (raw: string) => okOf(await callTool(raw, 'get_gym', {})) as { keptLifts: Array<{ exerciseId: string; name: string }> };

  it('lists live kept lifts, oldest first, by library name; skips an id no longer in the catalogue', async () => {
    const u = await seedUser('Kept Lifts Reader');
    const g = await issueGrant(u, { gym: 'read' }, BOTH);
    const owner = { documentId: u.documentId };
    const docs = getStrapi().documents(KEPT as never);
    await docs.create({ data: { clientId: uuid(), exerciseId: LIFTS[11], addedAt: '2026-12-02T10:00:00.000Z', owner: owner.documentId } } as never);
    await docs.create({ data: { clientId: uuid(), exerciseId: LIFTS[10], addedAt: '2026-12-01T10:00:00.000Z', owner: owner.documentId } } as never);
    await docs.create({ data: { clientId: uuid(), exerciseId: 'retired-lift', addedAt: '2026-12-03T10:00:00.000Z', owner: owner.documentId } } as never);
    await docs.create({ data: { clientId: uuid(), exerciseId: LIFTS[12], addedAt: '2026-12-04T10:00:00.000Z', deletedAt: new Date().toISOString(), owner: owner.documentId } } as never);
    const names = new Map((EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string; name: string }>).map((e) => [e.id, e.name]));
    expect((await callGetGym(g.raw)).keptLifts).toEqual([
      { exerciseId: LIFTS[10], name: names.get(LIFTS[10]) },
      { exerciseId: LIFTS[11], name: names.get(LIFTS[11]) },
    ]);
  });
});

it('app-config answers liftLibrary: true', async () => {
  expect((await request().get('/api/app-config')).body.liftLibrary).toBe(true);
});
