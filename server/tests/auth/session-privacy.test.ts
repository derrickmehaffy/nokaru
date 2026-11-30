/**
 * SEC-046: sessions keep no IP address (src/auth/session-privacy.ts), expired sessions are purged
 * (src/lib/session-purge.ts), and the one-off migration cleans the rows stored before.
 */
import path from 'node:path';

import { purgeExpiredSessions } from '../../src/lib/session-purge';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, TEST_PASSWORD } from '../helpers/users';

const SESSION = 'plugin::end-users.session';
const MIGRATION = path.join(__dirname, '../../database/migrations/2026.11.30T00.00.00.sessions-no-ip.js');

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const rowOf = (bearer: string) => getStrapi().db.query(SESSION).findOne({ where: { token: bearer.split('.')[0] } });
const table = () => getStrapi().db.metadata.get(SESSION).tableName as string;

describe('no IP address on a session', () => {
  it('a sign-in stores ipAddress null, and the session list shows null', async () => {
    const user = await createUser({ role: 'Member' });
    // A second sign-in, from a forwarded address
    const again = await request().post('/api/auth/sign-in/email').set('X-Forwarded-For', '203.0.113.7').send({ email: user.email, password: TEST_PASSWORD });
    for (const token of [user.token, again.headers['set-auth-token']]) {
      expect((await rowOf(token))?.ipAddress ?? null).toBeNull();
    }
    const list = await request().get('/api/auth/list-sessions').set(as(user.token));
    expect(list.status).toBe(200);
    for (const session of list.body as Array<{ ipAddress?: string | null }>) expect(session.ipAddress ?? null).toBeNull();
  });
});

describe('the daily purge', () => {
  it('deletes expired sessions only, in batches', async () => {
    const live = await createUser({ role: 'Member' });
    const gone = await createUser({ role: 'Member' });
    const knex = getStrapi().db.connection;
    const past = new Date(Date.now() - 60_000);
    await knex(table()).where({ token: gone.token.split('.')[0] }).update({ expires_at: past });
    // A backlog bigger than one batch (500), all expired
    const template = await knex(table()).where({ token: gone.token.split('.')[0] }).first();
    const extra = Array.from({ length: 520 }, (_, i) => {
      const { id: _id, ...rest } = template;
      return { ...rest, document_id: `purge-${i}-${Date.now()}`, token: `purge-token-${i}-${Date.now()}` };
    });
    await knex.batchInsert(table(), extra, 100);

    expect(await purgeExpiredSessions(getStrapi())).toBe(521);
    expect(await rowOf(gone.token)).toBeNull();
    expect(await rowOf(live.token)).not.toBeNull();
    expect((await request().get('/api/me').set(as(live.token))).status).toBe(200);
    expect(await purgeExpiredSessions(getStrapi())).toBe(0);
  });
});

describe('the one-off migration', () => {
  it('nulls every stored IP and deletes expired rows; a second run changes nothing', async () => {
    const a = await createUser({ role: 'Member' });
    const b = await createUser({ role: 'Member' });
    const knex = getStrapi().db.connection;
    // Rows as they were before session-privacy.ts: an IP on each, one of them expired
    await knex(table()).whereIn('token', [a.token.split('.')[0], b.token.split('.')[0]]).update({ ip_address: '198.51.100.23' });
    await knex(table()).where({ token: b.token.split('.')[0] }).update({ expires_at: new Date(Date.now() - 60_000) });

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const migration = require(MIGRATION) as { up(knex: unknown, db: unknown): Promise<void> };
    await migration.up(knex, getStrapi().db);
    expect(Number((await knex(table()).whereNotNull('ip_address').count({ n: '*' }).first())?.n)).toBe(0);
    expect(await rowOf(b.token)).toBeNull();
    expect(await rowOf(a.token)).not.toBeNull();

    const before = await knex(table()).count({ n: '*' }).first();
    await migration.up(knex, getStrapi().db);
    expect(await knex(table()).count({ n: '*' }).first()).toEqual(before);
    expect((await request().get('/api/me').set(as(a.token))).status).toBe(200);
  });

  it('does nothing on a database with no sessions table yet', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const migration = require(MIGRATION) as { up(knex: unknown, db: unknown): Promise<void> };
    const knex = getStrapi().db.connection;
    const fakeDb = { metadata: { get: () => ({ tableName: 'no_such_sessions_table' }) } };
    await expect(migration.up(knex, fakeDb)).resolves.toBeUndefined();
  });
});
