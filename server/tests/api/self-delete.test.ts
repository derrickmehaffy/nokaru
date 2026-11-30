import { TYPES, uuid } from '../helpers/fixtures';
import { TEST_PASSWORD, as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const USER = 'plugin::end-users.user';
const USAGE = 'api::ai-usage.ai-usage';

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

const del = (token: string | null, body: unknown = { password: TEST_PASSWORD }) => {
  let req = request().delete('/api/me');
  if (token) req = req.set(as(token));
  return req.send(body as object);
};
const userRow = (documentId: string) => getStrapi().db.query(USER).findOne({ where: { documentId }, select: ['id'] }) as Promise<{ id: number } | null>;
const engineRows = async (documentId: string) => ({
  sessions: await getStrapi().db.query('plugin::end-users.session').count({ where: { userId: documentId } }),
  accounts: await getStrapi().db.query('plugin::end-users.account').count({ where: { userId: documentId } }),
});

/** A meal and one ledger row, so the cascade has something to do. */
async function seed(user: { token: string; documentId: string }) {
  const meal = TYPES.find((t) => t.name === 'meal-entry')!;
  expect((await request().post(meal.path).set(as(user.token)).send({ data: meal.input() })).status).toBe(201);
  const id = (await userRow(user.documentId))!.id;
  const month = new Date().toISOString().slice(0, 7);
  await getStrapi().db.query(USAGE).create({ data: { owner: id, clientId: uuid(), month, localDate: `${month}-01`, inputTokens: 1, outputTokens: 1, costUsd: 0.1, model: 'm' } });
  return id;
}

it('A deletes their own account: 204, everything of A is gone, B is untouched, and A is signed out', async () => {
  const A = await createUser({ role: 'Member' });
  const B = await createUser({ role: 'Member' });
  const aId = await seed(A);
  await seed(B);
  const bMeals = await getStrapi().db.query('api::meal-entry.meal-entry').count({ where: { owner: { documentId: B.documentId } } });

  const res = await del(A.token);
  expect(res.status).toBe(204);

  expect(await userRow(A.documentId)).toBeNull();
  expect(await getStrapi().db.query('api::meal-entry.meal-entry').count({ where: { owner: { id: aId } } })).toBe(0);
  expect(await engineRows(A.documentId)).toEqual({ sessions: 0, accounts: 0 });
  // B: same rows, still signed in
  expect(await getStrapi().db.query('api::meal-entry.meal-entry').count({ where: { owner: { documentId: B.documentId } } })).toBe(bMeals);
  expect((await request().get('/api/me').set(as(B.token))).status).toBe(200);
  // A's old Bearer no longer works, and a retry is 401, not a second delete
  expect((await request().get('/api/me').set(as(A.token))).status).toBe(401);
  expect((await del(A.token)).status).toBe(401);
});

it('a wrong password deletes nothing: 403 with a generic message, and the user can still sign in', async () => {
  const user = await createUser({ role: 'Member' });
  await seed(user);
  const res = await del(user.token, { password: 'not-the-password-1' });
  expect(res.status).toBe(403);
  expect(res.body.error.message).toBe('Your password could not be verified');
  expect(await userRow(user.documentId)).not.toBeNull();
  expect((await request().get('/api/me').set(as(user.token))).status).toBe(200);
  expect(await getStrapi().db.query('api::meal-entry.meal-entry').count({ where: { owner: { documentId: user.documentId } } })).toBe(1);
});

it('the password is required: missing, empty or too long is 400', async () => {
  const user = await createUser({ role: 'Member' });
  for (const body of [{}, { password: '' }, { password: 'x'.repeat(257) }, { password: 12345678 }]) {
    expect((await del(user.token, body)).status).toBe(400);
  }
  expect(await userRow(user.documentId)).not.toBeNull();
});

it('5 wrong passwords in 15 minutes, then 429, even with the right one', async () => {
  const user = await createUser({ role: 'Member' });
  for (let i = 0; i < 5; i += 1) expect((await del(user.token, { password: `wrong-password-${i}` })).status).toBe(403);
  const blocked = await del(user.token);
  expect(blocked.status).toBe(429);
  expect(blocked.body.error.details.code).toBe('too_many_attempts');
  expect(await userRow(user.documentId)).not.toBeNull();
  // Another account is not affected by this one's failures
  const other = await createUser({ role: 'Member' });
  expect((await del(other.token)).status).toBe(204);
});

it('a Pending user can delete their account too', async () => {
  const pending = await createUser({ role: 'Pending' });
  expect((await del(pending.token)).status).toBe(204);
  expect(await userRow(pending.documentId)).toBeNull();
});

it('signed out: refused, nothing deleted', async () => {
  expect([401, 403]).toContain((await del(null)).status);
});

it('the password may also be sent in { data }', async () => {
  const user = await createUser({ role: 'Member' });
  expect((await del(user.token, { data: { password: TEST_PASSWORD } })).status).toBe(204);
});

it("all of A's sessions are revoked, not just the one used", async () => {
  const A = await createUser({ role: 'Member' });
  const row = (await getStrapi().db.query(USER).findOne({ where: { documentId: A.documentId }, select: ['email'] })) as { email: string };
  const second = await request().post('/api/auth/sign-in/email').send({ email: row.email, password: TEST_PASSWORD });
  const otherToken = second.headers['set-auth-token'] as string;
  expect(otherToken).toBeTruthy();
  expect((await del(A.token)).status).toBe(204);
  expect((await request().get('/api/me').set(as(otherToken))).status).toBe(401);
});

it('concurrent wrong passwords cannot pass the limit (checked and counted before the verify)', async () => {
  const user = await createUser({ role: 'Member' });
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => del(user.token, { password: `wrong-${i}-password` })));
  const statuses = results.map((r) => r.status);
  expect(statuses.filter((s) => s === 403)).toHaveLength(5);
  expect(statuses.filter((s) => s === 429)).toHaveLength(7);
  expect(await userRow(user.documentId)).not.toBeNull();
});
