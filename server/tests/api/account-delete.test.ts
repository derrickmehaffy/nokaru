import { TYPES, uuid } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { OWNED_UIDS } from '../../src/lib/account-data';
import { monthSpentUsd } from '../../src/middlewares/meal-estimate';

const USER = 'plugin::end-users.user';
const USAGE = 'api::ai-usage.ai-usage';
const PHOTO = 'api::meal-photo.meal-photo';
const FOOD_PROFILE = 'api::food-profile.food-profile';

type U = { token: string; documentId: string };

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

const idOf = async (documentId: string) =>
  ((await getStrapi().db.query(USER).findOne({ where: { documentId }, select: ['id'] })) as { id: number }).id;

/** One row of every per-user type (one of them tombstoned), a thumbnail, a profile and 2 ledger rows. */
async function seed(user: U) {
  const strapi = getStrapi();
  const id = await idOf(user.documentId);
  for (const t of TYPES) {
    const res = await request().post(t.path).set(as(user.token)).send({ data: t.input() });
    expect(res.status).toBe(201);
    if (t.name === 'day-off') {
      await request().put(`${t.path}/${res.body.data.documentId}`).set(as(user.token)).send({ data: { deletedAt: new Date().toISOString() } });
    }
    if (t.name === 'meal-entry') {
      await strapi.db.query(PHOTO).create({
        data: { owner: id, mealEntry: res.body.data.documentId, mime: 'image/jpeg', width: 1, height: 1, bytes: 1, data: 'AA==' },
      });
    }
  }
  await request()
    .put('/api/me/profile')
    .set(as(user.token))
    .send({
      data: {
        heightCm: 170, birthDate: '1990-01-01', sex: 'male', activityLevel: 'sedentary', goalWeightKg: 50,
        startWeightKg: 60, startDate: '2026-11-28', units: 'metric', timezone: 'UTC', theme: 'dark',
      },
    });
  const month = new Date().toISOString().slice(0, 7);
  const day = new Date().toISOString().slice(0, 10);
  for (const cost of [0.25, 0.5]) {
    await strapi.db.query(USAGE).create({ data: { owner: id, clientId: uuid(), month, localDate: day, inputTokens: 1, outputTokens: 1, costUsd: cost, model: 'm' } });
  }
  // Claude's change log (M7b): deleted with the account
  await strapi.db.query('api::mcp-change.mcp-change').create({ data: { owner: id, grantId: 1, tool: 'log_weight', type: 'weight', entryDocumentId: 'x', entryUpdatedAt: new Date() } });
  // A confirmation Claude was waiting on (mcp-write.md §6a): deleted with the account
  await strapi.db.query('api::mcp-confirm.mcp-confirm').create({
    data: { owner: id, tokenHash: uuid().replace(/-/g, '').padEnd(64, '0'), grantId: 1, tool: 'delete_meal', argsHash: '0'.repeat(64), entryDocumentId: 'x', entryUpdatedAt: '0', expiresAt: new Date(Date.now() + 60_000) },
  });
  // The food profile (food-profile.md §8.5): hard-deleted with the account
  await strapi.db.query(FOOD_PROFILE).create({ data: { owner: id, ownerId: id, cuisines: ['thai'], notes: 'Test note' } });
  return id;
}

/** How many rows of each owned type belong to `userId` (tombstones included). */
const counts = async (userId: number) => {
  const out: Record<string, number> = {};
  for (const uid of [...OWNED_UIDS, USAGE]) out[uid] = await getStrapi().db.query(uid).count({ where: { owner: { id: userId } } });
  return out;
};

describe.each([
  ['the Document Service (the admin, Better Auth)', (documentId: string) => getStrapi().documents(USER as never).delete({ documentId } as never)],
  ["the end-users plugin's user service", (documentId: string) => getStrapi().plugin('end-users').service('user').delete(documentId)],
])('deleting an end user through %s', (_path, deleteUser) => {
  let A: U;
  let B: U;
  let aId: number;
  let bId: number;
  let bBefore: Record<string, number>;

  beforeAll(async () => {
    A = await createUser({ role: 'Member' });
    B = await createUser({ role: 'Member' });
    aId = await seed(A);
    bId = await seed(B);
    bBefore = await counts(bId);
  });

  it("deletes every per-user row and thumbnail of A, tombstones included; keeps A's ledger costs, anonymised", async () => {
    const spentBefore = await monthSpentUsd(getStrapi());
    const usageBefore = await getStrapi().db.query(USAGE).count();
    const aUsage = (await getStrapi().db.query(USAGE).findMany({ where: { owner: { id: aId } }, select: ['id'] })) as Array<{ id: number }>;
    expect(aUsage).toHaveLength(2);
    expect((await counts(aId))[PHOTO]).toBe(1);

    await deleteUser(A.documentId);

    expect(await getStrapi().db.query(USER).findOne({ where: { documentId: A.documentId } })).toBeNull();
    const after = await counts(aId);
    for (const uid of OWNED_UIDS) expect([uid, after[uid]]).toEqual([uid, 0]);
    // The food profile, checked directly, not through OWNED_UIDS (QA 3 on #673): no row by ownerId either
    expect(await getStrapi().db.query(FOOD_PROFILE).count({ where: { ownerId: aId } })).toBe(0);
    // Ledger rows survive with no owner and no clientId; the month's spend is unchanged
    expect(after[USAGE]).toBe(0);
    expect(await getStrapi().db.query(USAGE).count()).toBe(usageBefore);
    expect(await monthSpentUsd(getStrapi())).toBeCloseTo(spentBefore, 6);
    // A's two ledger rows are still there, with no owner and no clientId
    const kept = (await getStrapi().db.query(USAGE).findMany({
      where: { id: { $in: aUsage.map((r) => r.id) } },
      select: ['clientId', 'costUsd'],
      populate: { owner: { select: ['id'] } },
    })) as Array<{ clientId: string | null; owner: unknown }>;
    expect(kept).toHaveLength(2);
    for (const row of kept) expect(row).toMatchObject({ clientId: null, owner: null });
  });

  it("leaves B's rows exactly as they were", async () => {
    expect(await counts(bId)).toEqual(bBefore);
    expect(await getStrapi().db.query(FOOD_PROFILE).count({ where: { ownerId: bId } })).toBe(1);
    expect((await request().get('/api/me').set(as(B.token))).status).toBe(200);
  });

  it("A's token no longer works", async () => {
    expect([401, 403]).toContain((await request().get('/api/me').set(as(A.token))).status);
  });
});

it('a food profile whose owner link is missing is deleted with the account too, by its ownerId (Security on #673)', async () => {
  const user = await createUser({ role: 'Member' });
  const id = await idOf(user.documentId);
  await getStrapi().db.query(FOOD_PROFILE).create({ data: { ownerId: id, spice: 'mild' } });
  expect(await getStrapi().db.query(FOOD_PROFILE).count({ where: { ownerId: id } })).toBe(1);
  await getStrapi().plugin('end-users').service('user').delete(user.documentId);
  expect(await getStrapi().db.query(FOOD_PROFILE).count({ where: { ownerId: id } })).toBe(0);
});

it('Better Auth does not expose self-deletion (POST /api/auth/delete-user is not a route)', async () => {
  const user = await createUser({ role: 'Member' });
  const res = await request().post('/api/auth/delete-user').set(as(user.token)).send({});
  expect([404, 405]).toContain(res.status);
  expect(await getStrapi().db.query(USER).findOne({ where: { documentId: user.documentId } })).not.toBeNull();
});
