/**
 * scripts/qa-voice-grant.ts (docs/qa/voice-commands.md): the grant a device pass uses works on the
 * real endpoint at Gym: write, and nothing wider; it refuses accounts that couldn't consent.
 */
import { randomUUID } from 'node:crypto';

import { QA_CLIENT_HOST, issueQaGrant, revokeQaGrants } from '../../scripts/qa-voice-grant';
import { loadedDatabase } from '../../scripts/qa-voice-guards';
import { LIVE_START } from '../../src/lib/mcp-areas';
import { HOST, callTool, okOf, q, seedUser } from '../helpers/mcp';
import { APP_DIR } from '../helpers/env';
import { getStrapi, request, setupStrapi, teardownStrapi, testDatabaseClient } from '../helpers/strapi';
import { createUser } from '../helpers/users';

const GRANT = 'plugin::end-users-mcp.mcp-grant';
const ORIGIN = `http://${HOST}`;

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const emailOf = async (id: number) => ((await q('plugin::end-users.user').findOne({ where: { id }, select: ['email'] })) as { email: string }).email;

describe('the loaded-database check (Security on #795)', () => {
  it('reads the shape Strapi actually loads: this suite’s SQLite file in .tmp passes, Postgres is refused', () => {
    const verdict = loadedDatabase(getStrapi().config.get('database.connection'), getStrapi().config.get('environment'), APP_DIR);
    expect(verdict.ok).toBe(testDatabaseClient() === 'sqlite');
  });
});

describe('issueQaGrant', () => {
  it('a Gym: write grant on the main connector whose token runs the voice tools through the endpoint', async () => {
    const u = await seedUser('Quinn Qavoice');
    const issued = await issueQaGrant(getStrapi(), await emailOf(u.id), ORIGIN);
    const grant = (await q(GRANT).findOne({ where: { documentId: issued.grantDocumentId } })) as { areas: unknown; clientHost: string; connector: string | null };
    expect(grant).toMatchObject({ areas: { gym: 'write' }, clientHost: QA_CLIENT_HOST, connector: null });
    expect(Date.parse(issued.expiresAt) - Date.now()).toBeLessThanOrEqual(60 * 60 * 1000);
    expect(okOf(await callTool(issued.token, 'start_workout', { clientId: randomUUID() }))).toMatchObject({ status: 'requested' });
    expect(await q(LIVE_START).count({ where: { ownerId: u.id } })).toBe(1);
    // Gym only: another area is off
    expect((await callTool(issued.token, 'list_meals', { from: '2026-12-01', to: '2026-12-01' })).result.structuredContent).toMatchObject({ status: 'area_off', area: 'meals' });
    // It shows in the app's Connected apps
    const apps = await request().get('/api/me/connected-apps').set('Authorization', `Bearer ${u.token}`);
    expect(apps.body.apps.map((a: { id: string }) => a.id)).toContain(issued.grantDocumentId);
  });

  it('revoke ends the grant and its token', async () => {
    const u = await seedUser('Rex Revoked');
    const email = await emailOf(u.id);
    const issued = await issueQaGrant(getStrapi(), email, ORIGIN);
    expect(await revokeQaGrants(getStrapi(), email)).toBe(1);
    const after = await callTool(issued.token, 'workout_status', {}).catch((e: Error) => e);
    expect(after instanceof Error ? after.message : JSON.stringify(after)).toMatch(/401|not|invalid|revoked/i);
  });

  it('refuses an account that isn’t @example.test, doesn’t exist, has Claude access off, or isn’t a Member', async () => {
    const off = await createUser({ role: 'Member', name: 'Ola Off' });
    const pending = await createUser({ role: 'Pending', name: 'Pip Pending' });
    await expect(issueQaGrant(getStrapi(), 'someone@gmail.com', ORIGIN)).rejects.toThrow(/@example\.test/);
    await expect(issueQaGrant(getStrapi(), 'nobody-here@example.test', ORIGIN)).rejects.toThrow(/no account/);
    await expect(issueQaGrant(getStrapi(), off.email, ORIGIN)).rejects.toThrow(/Claude access is off/);
    await getStrapi().plugin('end-users').service('profile').updateForUser(pending.documentId, { data: { mcpSharing: true } });
    await expect(issueQaGrant(getStrapi(), pending.email, ORIGIN)).rejects.toThrow(/approved Member/);
    expect(await q(GRANT).count({ where: { clientHost: QA_CLIENT_HOST, user: { email: { $in: [off.email, pending.email] } } } })).toBe(0);
  });
});
