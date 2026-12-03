/**
 * Live gym logging under concurrency (docs/contracts/mcp-live-gym.md §10, "Concurrency, on
 * Postgres"; QA 3 runs these on server-postgres). With the in-process queue turned off (as a second
 * instance would see it), only the database serializes the writers: the unique `ownerId`, the one
 * conditional update of a PUT, the first-write-wins `UPDATE … WHERE status = 'pending'`, and the
 * advisory locks around the caps. On SQLite (one connection) they pass by construction.
 */
import { randomUUID } from 'node:crypto';

import { LIVE_COMMAND, LIVE_SESSION } from '../../src/lib/mcp-areas';
import { LIVE_MAX_PENDING, liveWriters } from '../../src/lib/mcp-live';
import { setInProcessLocks } from '../../src/lib/owner-lock';
import { CONSENT_GYM_WORDING_VERSION } from '../../src/plugins/end-users-mcp/server/lib/copy';
import type { AccessGrant } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { BOTH, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const GRANT = 'plugin::end-users-mcp.mcp-grant';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

beforeAll(async () => {
  await setupStrapi();
  setInProcessLocks(false);
});
afterAll(async () => {
  setInProcessLocks(true);
  await teardownStrapi();
});

const ref = (exerciseId: string, setIndex: number) => ({ exerciseId, setIndex });
const snap = (openedAt: Date, version = 0, sessionClientId = randomUUID()) => ({
  sessionClientId,
  openedAt: openedAt.toISOString(),
  version,
  units: 'kg',
  current: null,
  next: null,
  restEndsAt: null,
  queue: [ref('leg-press', 1), ref('leg-press', 2)],
  exercises: [{ exerciseId: 'leg-press', sets: [1, 2].map((setIndex) => ({ setIndex, warmup: false, reps: 8, weight: 40, done: false })) }],
});
const put = (u: McpUser, body: unknown) => request().put('/api/me/live-session').set(as(u.token)).send(body as object);

/** A gym grant as the registry hands it to a writer. */
async function gymGrant(u: McpUser): Promise<AccessGrant> {
  const grant = await q(GRANT).create({
    data: { user: u.id, clientId: CLIENT, clientHost: 'claude.ai', scope: BOTH, includeHealthConnect: false, areas: { gym: 'write' }, ceiling: { gym: 'write' }, connector: 'gym', consentVersion: CONSENT_GYM_WORDING_VERSION },
  });
  return { userId: u.id, userDocumentId: u.documentId, grantId: grant.id, clientId: CLIENT, clientHost: 'claude.ai', scope: BOTH.split(' '), includeHealthConnect: false, areas: { gym: 'write' }, consentVersion: CONSENT_GYM_WORDING_VERSION, connector: 'gym' };
}

it('one live-session per owner: racing first PUTs leave one row', async () => {
  const u = await seedUser('Rio Racefirst');
  const base = Date.now() - 30 * 60_000;
  const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => put(u, snap(new Date(base + i * 1000)))));
  expect(answers.every((a) => a.status === 200 || a.status === 409)).toBe(true);
  expect(await q(LIVE_SESSION).count({ where: { ownerId: u.id } })).toBe(1);
  // The newest session holds it, whichever order they ran in
  expect(new Date((await q(LIVE_SESSION).findOne({ where: { ownerId: u.id } })).openedAt).getTime()).toBe(base + 7000);
});

it('racing PUTs: the version and takeover checks are one conditional update, so the highest version and the newest session win', async () => {
  const u = await seedUser('Vic Versionrace');
  const opened = new Date(Date.now() - 20 * 60_000);
  const s = snap(opened, 0);
  expect((await put(u, s)).status).toBe(200);
  const versions = await Promise.all(Array.from({ length: 10 }, (_, i) => put(u, { ...s, version: i + 1 })));
  expect(versions.filter((a) => a.status !== 200).every((a) => a.status === 409 && a.body.error.details.code === 'stale_snapshot')).toBe(true);
  expect((await q(LIVE_SESSION).findOne({ where: { ownerId: u.id } })).version).toBe(10);

  // Two sessions opened at the same moment, racing: exactly one holds it, the other is 409
  const t = new Date(Date.now() - 5 * 60_000);
  const [a, b] = await Promise.all([put(u, snap(t)), put(u, snap(t))]);
  expect([a.status, b.status].sort()).toEqual([200, 409]);
  expect((a.status === 409 ? a : b).body.error.details.code).toBe('held_by_other_session');
  expect(await q(LIVE_SESSION).count({ where: { ownerId: u.id } })).toBe(1);
});

it('first write wins on a result, under parallel posts', async () => {
  const u = await seedUser('Fen Firstwins');
  const grant = await gymGrant(u);
  const s = snap(new Date(Date.now() - 60_000));
  await put(u, s);
  const clientId = randomUUID();
  await liveWriters(getStrapi())(grant, 'do_later').doLater!({ clientId });
  const bodies = Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? { status: 'applied' } : { status: 'refused', refusal: 'changed' }));
  const answers = await Promise.all(bodies.map((body) => request().post(`/api/me/live-commands/${clientId}/result`).set(as(u.token)).send(body)));
  const stored = await q(LIVE_COMMAND).findOne({ where: { clientId } });
  for (const a of answers) expect(a.body).toEqual({ clientId, status: stored.status, refusal: stored.refusal ?? null });
  // Its change row (mcp-live-gym.md §8a) took only the winner's status (QA 3 on #547)
  expect((await q('api::mcp-change.mcp-change').findOne({ where: { type: 'gym', entryDocumentId: clientId } })).liveStatus).toBe(stored.status);
  // A later result with the other status changes nothing, on the command or on its change row: the row
  // follows only an update that changed the command (QA 3 on #555), whichever result won the race
  const late = stored.status === 'applied' ? { status: 'refused', refusal: 'changed' } : { status: 'applied' };
  expect((await request().post(`/api/me/live-commands/${clientId}/result`).set(as(u.token)).send(late)).body).toEqual({ clientId, status: stored.status, refusal: stored.refusal ?? null });
  expect((await q('api::mcp-change.mcp-change').findOne({ where: { type: 'gym', entryDocumentId: clientId } })).liveStatus).toBe(stored.status);
});

it('50 pending holds under parallel commands', async () => {
  const u = await seedUser('Pax Parallel');
  const grant = await gymGrant(u);
  const s = snap(new Date(Date.now() - 60_000));
  await put(u, s);
  const at = new Date();
  for (let i = 0; i < LIVE_MAX_PENDING - 2; i += 1) {
    await q(LIVE_COMMAND).create({ data: { owner: u.id, ownerId: u.id, clientId: randomUUID(), grantId: grant.grantId, sessionClientId: s.sessionClientId, kind: 'do_later', at, status: 'pending' } });
  }
  const writers = liveWriters(getStrapi());
  const answers = await Promise.all(Array.from({ length: 10 }, () => writers(grant, 'do_later').doLater!({ clientId: randomUUID() })));
  expect(answers.filter((a) => a.status === 'saved')).toHaveLength(2);
  expect(await q(LIVE_COMMAND).count({ where: { ownerId: u.id, status: 'pending' } })).toBe(LIVE_MAX_PENDING);
});

it('the per-minute and daily caps hold under parallel reservations (the database lock alone)', async () => {
  const u = await seedUser('Cap Concurrent');
  const grant = await gymGrant(u);
  const audits = getStrapi().plugin('end-users-mcp').service('audit');
  const entry = { userId: u.id, grantId: grant.grantId, clientId: CLIENT, tool: 'log_set', scope: BOTH };
  const caps = { perGrantPerDay: 150, perUserPerDay: 300, perGrantPerMinute: 20 };
  const minute = await Promise.all(Array.from({ length: 30 }, () => audits.reserveLive(entry, caps, new Date(), { localLock: false })));
  expect(minute.filter((id: number | null) => id !== null)).toHaveLength(20);

  const other = await gymGrant(u);
  const daily = { perGrantPerDay: 25, perUserPerDay: 30, perGrantPerMinute: 1000 };
  const both = await Promise.all(
    Array.from({ length: 30 }, (_, i) => audits.reserveLive({ ...entry, grantId: i % 2 === 0 ? grant.grantId : other.grantId }, daily, new Date(), { localLock: false }))
  );
  // 20 already today on the first grant (at most 5 more there), and the user's 30 in all
  expect(both.filter((id: number | null) => id !== null)).toHaveLength(10);
  expect(await q(AUDIT).count({ where: { user: { id: u.id }, live: true } })).toBe(30);
  expect(await q(AUDIT).count({ where: { grantId: grant.grantId, live: true } })).toBeLessThanOrEqual(25);
});
