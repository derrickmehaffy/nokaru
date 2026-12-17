/** Settings › Security, sessions (phase 4, P4-2): GET/DELETE /api/me/sessions, revoke-others. */
import { sessionCalls } from '../../src/api/me/controllers/sessions';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, TEST_PASSWORD } from '../helpers/users';

const SESSION = 'plugin::end-users.session';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const signIn = async (email: string, userAgent: string) =>
  (await request().post('/api/auth/sign-in/email').set('User-Agent', userAgent).send({ email, password: TEST_PASSWORD })).headers['set-auth-token'] as string;
const list = (token: string) => request().get('/api/me/sessions').set(as(token));

it('lists the live sessions, current flagged, with a device label, and no token or IP', async () => {
  const user = await createUser({ role: 'Member' });
  const phone = await signIn(user.email, 'Nokaru/1.2.0 (Android 16; SM-F966)');
  await signIn(user.email, 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0 Safari/537.36');
  const res = await list(phone);
  expect(res.status).toBe(200);
  const rows = res.body.data as Array<Record<string, unknown>>;
  expect(rows).toHaveLength(3);
  expect(rows.filter((r) => r.current)).toHaveLength(1);
  expect(rows.find((r) => r.current)?.device).toBe('the Nokaru app on Android 16 (SM-F966)');
  expect(rows.map((r) => r.device)).toContain('Chrome on Linux');
  for (const row of rows) {
    expect(Object.keys(row).sort()).toEqual(['createdAt', 'current', 'device', 'expiresAt', 'id', 'kind', 'lastActiveAt']);
    // web-session.md §2: sessions signed in without the web origin are app sessions
    expect(row.kind).toBe('app');
  }
  expect(JSON.stringify(res.body)).not.toContain(phone.split('.')[0]);
});

it('a crafted device model never reaches the list: only one no-space token is kept (PM on #163)', async () => {
  const user = await createUser({ role: 'Member' });
  const crafted = await signIn(user.email, 'Nokaru/1.2.0 (Android 16; Call support at 555)');
  const res = await list(crafted);
  const rows = res.body.data as Array<{ current: boolean; device: string }>;
  expect(rows.find((r) => r.current)?.device).toBe('the Nokaru app on Android 16');
  // The words can't occur by chance; digits can (a timestamp's milliseconds), so those are checked
  // in the device labels only
  expect(JSON.stringify(res.body)).not.toContain('Call support');
  for (const row of rows) expect(row.device).not.toMatch(/555/);
});

it('a session older than a day still lists (no freshness check), and expired ones are left out', async () => {
  const user = await createUser({ role: 'Member' });
  const old = await signIn(user.email, 'okhttp/4.12.0');
  const knex = getStrapi().db.connection;
  const table = getStrapi().db.metadata.get(SESSION).tableName;
  await knex(table).where({ token: old.split('.')[0] }).update({ created_at: new Date(Date.now() - 3 * 86_400_000), updated_at: new Date(Date.now() - 2 * 86_400_000) });
  await knex(table).where({ token: user.token.split('.')[0] }).update({ expires_at: new Date(Date.now() - 1000) });
  const res = await list(old);
  expect(res.status).toBe(200);
  expect(res.body.data).toHaveLength(1);
  expect(res.body.data[0]).toMatchObject({ current: true, device: 'the Nokaru app' });
});

it('revokes one session by id: that token is signed out at once; this one keeps working', async () => {
  const user = await createUser({ role: 'Member' });
  const other = await signIn(user.email, 'okhttp/4.12.0');
  const target = (await list(user.token)).body.data.find((r: { current: boolean }) => !r.current);
  const res = await request().delete(`/api/me/sessions/${target.id}`).set(as(user.token));
  expect(res.status).toBe(204);
  expect((await request().get('/api/me').set(as(other))).status).toBe(401);
  expect((await request().get('/api/me').set(as(user.token))).status).toBe(200);
});

it("another user's session, an unknown id and a junk id are all 404 (no oracle)", async () => {
  const a = await createUser({ role: 'Member' });
  const b = await createUser({ role: 'Member' });
  const bSession = (await list(b.token)).body.data[0].id;
  for (const id of [bSession, 'no-such-session', 'x'.repeat(200)]) {
    expect((await request().delete(`/api/me/sessions/${id}`).set(as(a.token))).status).toBe(404);
  }
  expect((await request().get('/api/me').set(as(b.token))).status).toBe(200);
});

it('revoking the current session is signing out', async () => {
  const user = await createUser({ role: 'Member' });
  const me = (await list(user.token)).body.data.find((r: { current: boolean }) => r.current);
  expect((await request().delete(`/api/me/sessions/${me.id}`).set(as(user.token))).status).toBe(204);
  expect((await request().get('/api/me').set(as(user.token))).status).toBe(401);
});

it('revoke-others ends every other session and says how many; this one stays', async () => {
  const user = await createUser({ role: 'Member' });
  const others = [await signIn(user.email, 'okhttp/4.12.0'), await signIn(user.email, 'okhttp/4.12.0')];
  const res = await request().post('/api/me/sessions/revoke-others').set(as(user.token));
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ revoked: 2 });
  for (const t of others) expect((await request().get('/api/me').set(as(t))).status).toBe(401);
  expect((await list(user.token)).body.data).toHaveLength(1);
});

it('Pending users manage their sessions too; signed out is refused (403, as for /api/me: EU-016)', async () => {
  const pending = await createUser({ role: 'Pending' });
  expect((await list(pending.token)).status).toBe(200);
  expect((await request().get('/api/me/sessions')).status).toBe(403);
});

it('at most 30 calls a minute per user, then 429', async () => {
  const user = await createUser({ role: 'Member' });
  sessionCalls.reset(user.documentId);
  for (let i = 0; i < 30; i++) expect((await list(user.token)).status).toBe(200);
  expect((await list(user.token)).status).toBe(429);
});
