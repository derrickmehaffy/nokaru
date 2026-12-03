/**
 * Live gym commands in "Recent changes by Claude" (docs/contracts/mcp-live-gym.md §8a, Security's and
 * QA 3's conditions on #545 and #547), and sharing off or a user out of good standing stopping
 * pending commands (§3, Security on #547).
 */
import { randomUUID } from 'node:crypto';

import { LIVE_COMMAND, LIVE_SESSION } from '../../src/lib/mcp-areas';
import { purgeChanges } from '../../src/lib/mcp-changes';
import { liveWriters, markCommand, pendingCommands, purgeLive, refuseDeadGrantCommands } from '../../src/lib/mcp-live';
import { CONSENT_GYM_WORDING_VERSION } from '../../src/plugins/end-users-mcp/server/lib/copy';
import type { AccessGrant } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { BOTH, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const GRANT = 'plugin::end-users-mcp.mcp-grant';
const CHANGE = 'api::mcp-change.mcp-change';
const MEAL = 'api::meal-entry.meal-entry';
const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const DAY = 86_400_000;

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const ref = (exerciseId: string, setIndex: number) => ({ exerciseId, setIndex });
/** Leg press, 3 working sets of 8 at 60 lb. */
const snap = (openedAt = new Date(Date.now() - 20 * 60_000), sessionClientId = randomUUID()) => ({
  sessionClientId,
  openedAt: openedAt.toISOString(),
  version: 0,
  units: 'lb',
  current: { exerciseId: 'leg-press', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 3, reps: 8, weight: 60 },
  next: null,
  restEndsAt: null,
  queue: [ref('leg-press', 1), ref('leg-press', 2), ref('leg-press', 3)],
  exercises: [{ exerciseId: 'leg-press', sets: [1, 2, 3].map((setIndex) => ({ setIndex, warmup: false, reps: 8, weight: 60, done: false })) }],
});
const put = (u: McpUser, body: unknown) => request().put('/api/me/live-session').set(as(u.token)).send(body as object);
const result = (u: McpUser, clientId: string, body: Record<string, unknown>) => request().post(`/api/me/live-commands/${clientId}/result`).set(as(u.token)).send(body);
const pendingOf = (u: McpUser, session: string) => request().get(`/api/me/live-commands?session=${session}&status=pending`).set(as(u.token));
const list = (u: McpUser, query = '') => request().get(`/api/me/claude-changes${query}`).set(as(u.token));
const gymRows = (u: McpUser) => q(CHANGE).findMany({ where: { owner: { id: u.id }, type: 'gym' }, orderBy: { id: 'asc' } });
const rowOf = (clientId: string) => q(CHANGE).findOne({ where: { type: 'gym', entryDocumentId: clientId } });
const commandOf = (clientId: string) => q(LIVE_COMMAND).findOne({ where: { clientId } });

/** A gym grant as the registry hands it to a writer. */
async function gymGrant(u: McpUser): Promise<AccessGrant> {
  const grant = await q(GRANT).create({
    data: { user: u.id, clientId: CLIENT, clientHost: 'claude.ai', scope: BOTH, includeHealthConnect: false, areas: { gym: 'write' }, ceiling: { gym: 'write' }, connector: 'gym', consentVersion: CONSENT_GYM_WORDING_VERSION },
  });
  return { userId: u.id, userDocumentId: u.documentId, grantId: grant.id, clientId: CLIENT, clientHost: 'claude.ai', scope: BOTH.split(' '), includeHealthConnect: false, areas: { gym: 'write' }, consentVersion: CONSENT_GYM_WORDING_VERSION, connector: 'gym' };
}
const writers = () => liveWriters(getStrapi());
const logSet = async (g: AccessGrant, clientId = randomUUID(), reps = 8) => {
  const answer = await writers()(g, 'log_set').logSet!({ clientId, reps });
  expect(answer.status).toBe('saved');
  return clientId;
};
const doLater = async (g: AccessGrant, clientId = randomUUID()) => {
  expect((await writers()(g, 'do_later').doLater!({ clientId })).status).toBe('saved');
  return clientId;
};

/** A user with an open session and a live gym grant. */
async function inWorkout(name: string) {
  const u = await seedUser(name);
  const g = await gymGrant(u);
  const s = snap();
  expect((await put(u, s)).status).toBe(200);
  return { u, g, s };
}

describe('one change row per command (§8a)', () => {
  it('log_set, do_later and undo_last each write one gym row: pending, ids and the tool only, no values', async () => {
    const { u, g, s } = await inWorkout('Gil Gymrow');
    const set = await logSet(g);
    const later = await doLater(g);
    const undo = randomUUID();
    expect((await writers()(g, 'undo_last').undoLast!({ clientId: undo })).status).toBe('saved');

    const rows = await gymRows(u);
    expect(rows.map((r: { tool: string; entryDocumentId: string }) => [r.tool, r.entryDocumentId])).toEqual([
      ['log_set', set],
      ['do_later', later],
      ['undo_last', undo],
    ]);
    for (const r of rows) {
      expect(r).toMatchObject({ type: 'gym', grantId: g.grantId, liveStatus: 'pending', liveSessionClientId: s.sessionClientId, snapshot: null, undoneAt: null, byClient: 'claude.ai' });
      // No numbers, no exercise, no text anywhere on the row
      expect(JSON.stringify(r)).not.toMatch(/leg-press|"reps"|"weight"|\b60\b/);
    }
  });

  it('a repeated clientId writes no second row', async () => {
    const { u, g } = await inWorkout('Rex Repeatrow');
    const id = await logSet(g);
    expect((await writers()(g, 'log_set').logSet!({ clientId: id, reps: 8 })).status).toBe('saved');
    expect(await gymRows(u)).toHaveLength(1);
  });

  it('a command that writes nothing (needs_confirmation, no session) writes no row', async () => {
    const { u, g } = await inWorkout('Nia Norow');
    expect((await writers()(g, 'log_set').logSet!({ clientId: randomUUID(), reps: 80 })).status).toBe('needs_confirmation');
    await getStrapi().db.query(LIVE_SESSION).deleteMany({ where: { ownerId: u.id } });
    expect((await writers()(g, 'do_later').doLater!({ clientId: randomUUID() })).status).toBe('no_session');
    expect(await gymRows(u)).toHaveLength(0);
  });
});

describe('liveStatus follows the command (§8a, QA 3)', () => {
  it('the phone’s result lands on the row; a second, competing result changes neither the command nor the row', async () => {
    const { u, g } = await inWorkout('Fia Firstresult');
    const a = await logSet(g);
    expect((await result(u, a, { status: 'applied' })).body).toEqual({ clientId: a, status: 'applied', refusal: null });
    expect((await rowOf(a)).liveStatus).toBe('applied');
    expect((await result(u, a, { status: 'refused', refusal: 'changed' })).body).toEqual({ clientId: a, status: 'applied', refusal: null });
    expect((await rowOf(a)).liveStatus).toBe('applied');

    const b = await doLater(g);
    expect((await result(u, b, { status: 'refused', refusal: 'already_done' })).status).toBe(200);
    expect((await result(u, b, { status: 'applied' })).body).toMatchObject({ status: 'refused', refusal: 'already_done' });
    expect((await rowOf(b)).liveStatus).toBe('refused');
  });

  it('two competing results in parallel: only the winner’s status is on the row', async () => {
    const { u, g } = await inWorkout('Pia Parallelresult');
    const id = await doLater(g);
    const answers = await Promise.all([result(u, id, { status: 'applied' }), result(u, id, { status: 'refused', refusal: 'changed' })]);
    const stored = await commandOf(id);
    for (const a of answers) expect(a.body.status).toBe(stored.status);
    expect((await rowOf(id)).liveStatus).toBe(stored.status);
  });

  it('a takeover refuses the old session’s pending commands and their rows; settled ones keep theirs', async () => {
    const { u, g } = await inWorkout('Tom Takeoverrow');
    const applied = await logSet(g);
    await result(u, applied, { status: 'applied' });
    const pending = await doLater(g);
    expect((await put(u, snap(new Date(Date.now() - 60_000)))).status).toBe(200);
    expect(await commandOf(pending)).toMatchObject({ status: 'refused', refusal: 'not_this_session' });
    expect((await rowOf(pending)).liveStatus).toBe('refused');
    expect((await rowOf(applied)).liveStatus).toBe('applied');
  });

  it('DELETE (session_closed) refuses the pending ones and their rows', async () => {
    const { u, g } = await inWorkout('Dee Deleterow');
    const id = await doLater(g);
    expect((await request().delete('/api/me/live-session').set(as(u.token))).status).toBe(204);
    expect(await commandOf(id)).toMatchObject({ status: 'refused', refusal: 'session_closed' });
    expect((await rowOf(id)).liveStatus).toBe('refused');
  });

  it('a dead grant (revoked) is refused invalid, and its row follows', async () => {
    const { u, g, s } = await inWorkout('Rae Revokedrow');
    const id = await doLater(g);
    await getStrapi().plugin('end-users-mcp').service('oauth').revokeGrant(g.grantId);
    expect((await pendingOf(u, s.sessionClientId)).body.commands).toEqual([]);
    expect(await commandOf(id)).toMatchObject({ status: 'refused', refusal: 'invalid' });
    expect((await rowOf(id)).liveStatus).toBe('refused');
  });
});

describe('the 7-day command purge (§8a)', () => {
  it('a settled command’s row keeps its status after the command is gone; one purged pending reads null', async () => {
    const { u, g } = await inWorkout('Pam Purgerow');
    const settled = await logSet(g);
    await result(u, settled, { status: 'applied' });
    const unsettled = await doLater(g);
    const refused = await doLater(g);
    await result(u, refused, { status: 'refused', refusal: 'changed' });
    const fresh = await doLater(g);
    const old = new Date(Date.now() - 8 * DAY);
    await q(LIVE_COMMAND).updateMany({ where: { clientId: { $in: [settled, unsettled, refused] } }, data: { at: old } });

    await purgeLive(getStrapi());
    for (const id of [settled, unsettled, refused]) expect(await commandOf(id)).toBeNull();
    expect((await rowOf(settled)).liveStatus).toBe('applied');
    expect((await rowOf(refused)).liveStatus).toBe('refused');
    expect((await rowOf(unsettled)).liveStatus).toBeNull();
    expect((await rowOf(fresh)).liveStatus).toBe('pending');

    // Day 10: the list still says applied, and null for the unsettled one
    const items = (await list(u, '?include=gym')).body.changes as Array<{ clientId: string; live: { status: string | null } }>;
    const statusOf = (id: string) => items.find((i) => i.clientId === id)?.live.status;
    expect([statusOf(settled), statusOf(unsettled), statusOf(refused)]).toEqual(['applied', null, 'refused']);
  });

  it('the 30-day change purge takes gym rows too', async () => {
    const { u, g } = await inWorkout('Ola Oldrow');
    const id = await doLater(g);
    await q(CHANGE).update({ where: { id: (await rowOf(id)).id }, data: { createdAt: new Date(Date.now() - 31 * DAY) } });
    expect(await purgeChanges(getStrapi())).toBeGreaterThanOrEqual(1);
    expect(await gymRows(u)).toHaveLength(0);
  });
});

describe('GET /api/me/claude-changes and gym items (§8a)', () => {
  const mealChange = async (u: McpUser) => {
    const meal = await q(MEAL).create({ data: { owner: u.id, clientId: randomUUID(), localDate: '2026-11-30', eatenAt: new Date(), slot: 'lunch', description: 'Plain rice', calories: 200, proteinG: 4, source: 'ai', estimateStatus: 'done', items: [] } });
    return q(CHANGE).create({ data: { owner: u.id, grantId: 1, tool: 'log_meal', type: 'meal', entryDocumentId: meal.documentId, entryClientId: meal.clientId, byClient: 'claude.ai', snapshot: null, entryUpdatedAt: meal.updatedAt } });
  };

  it('?include=gym returns gym items with exactly the contract’s shape, and no values', async () => {
    const { u, g, s } = await inWorkout('Ivy Includegym');
    const id = await logSet(g);
    await result(u, id, { status: 'applied' });
    const res = await list(u, '?include=gym');
    expect(res.status).toBe(200);
    const [item] = res.body.changes;
    const row = await rowOf(id);
    expect(item).toEqual({
      id: row.id,
      at: new Date(row.createdAt).toISOString(),
      tool: 'log_set',
      type: 'gym',
      documentId: null,
      clientId: id,
      byClient: 'claude.ai',
      undoable: false,
      undoneAt: null,
      live: { sessionClientId: s.sessionClientId, status: 'applied' },
    });
  });

  it('include takes only the literal gym: anything else is 400', async () => {
    const u = await seedUser('Oto Otherinclude');
    for (const query of ['?include=other', '?include=GYM', '?include=', '?include=gym,meal', '?include=gym&include=gym', '?include[]=gym']) {
      expect([query, (await list(u, query)).status]).toEqual([query, 400]);
    }
  });

  it('without include, none; 60 gym rows newer than 5 meal changes still give the 5 meals on the first page', async () => {
    const { u, g } = await inWorkout('Mo Mealsfirst');
    const meals = [];
    for (let i = 0; i < 5; i += 1) meals.push((await mealChange(u)).id);
    const at = new Date();
    for (let i = 0; i < 60; i += 1) {
      await q(CHANGE).create({ data: { owner: u.id, grantId: g.grantId, tool: 'do_later', type: 'gym', entryDocumentId: randomUUID(), snapshot: null, entryUpdatedAt: at, liveStatus: 'pending' } });
    }
    const plain = await list(u);
    expect(plain.status).toBe(200);
    expect(plain.body.changes.map((c: { id: number }) => c.id)).toEqual([...meals].reverse());
    expect(plain.body.changes.every((c: { type: string; live?: unknown }) => c.type === 'meal' && !('live' in c))).toBe(true);
    expect(plain.body.nextBefore).toBeNull();

    // With it, gym items page with the meals: 50, then 10 gym and the 5 meals
    const first = (await list(u, '?include=gym')).body;
    expect(first.changes).toHaveLength(50);
    expect(first.changes.every((c: { type: string }) => c.type === 'gym')).toBe(true);
    const second = (await list(u, `?include=gym&before=${first.nextBefore}`)).body;
    expect(second.changes.map((c: { type: string }) => c.type)).toEqual([...Array(10).fill('gym'), ...Array(5).fill('meal')]);
    expect(second.nextBefore).toBeNull();
  });

  it('undo on a gym item is 404, like any unknown id', async () => {
    const { u, g } = await inWorkout('Uma Undogym');
    const id = await logSet(g);
    const row = await rowOf(id);
    const res = await request().post(`/api/me/claude-changes/${row.id}/undo`).set(as(u.token)).send({});
    expect(res.status).toBe(404);
    expect((await rowOf(id)).undoneAt).toBeNull();
  });
});

describe('sharing off or out of good standing stops pending commands (§3, Security on #547)', () => {
  const profiles = () => getStrapi().plugin('end-users').service('profile');

  it('sharing switched off (an admin edit, grants untouched): not returned, not applied, refused invalid with the row', async () => {
    const { u, g, s } = await inWorkout('Sam Sharingoff');
    const a = await doLater(g);
    const b = await doLater(g);
    // Straight on the profile: no revocation runs, so only the live check stops them
    await profiles().updateForUser(u.documentId, { data: { mcpSharing: false } });
    expect(await q(GRANT).count({ where: { id: g.grantId, revokedAt: null } })).toBe(1);
    // The phone's result first: it can't apply one
    expect((await result(u, a, { status: 'applied' })).body).toEqual({ clientId: a, status: 'refused', refusal: 'invalid' });
    expect((await pendingOf(u, s.sessionClientId)).body.commands).toEqual([]);
    for (const id of [a, b]) {
      expect(await commandOf(id)).toMatchObject({ status: 'refused', refusal: 'invalid' });
      expect((await rowOf(id)).liveStatus).toBe('refused');
    }
    // And the voice flag is off
    expect((await put(u, { ...s, version: 1 })).body).toEqual({ voice: false });
  });

  it('PUT /api/me/mcp-sharing off refuses the pending commands at once', async () => {
    const { u, g } = await inWorkout('Sol Sharingput');
    const id = await doLater(g);
    expect((await request().put('/api/me/mcp-sharing').set(as(u.token)).send({ enabled: false })).status).toBe(200);
    expect(await commandOf(id)).toMatchObject({ status: 'refused', refusal: 'invalid' });
    expect((await rowOf(id)).liveStatus).toBe('refused');
  });

  it('PUT /api/me/mcp-sharing off refuses at once even with no grant left to revoke (QA 3 on #555)', async () => {
    const { u, g } = await inWorkout('Sid Sharingnone');
    const id = await doLater(g);
    // The grant ends straight in the database, so no refusal runs and the command is still pending
    await q(GRANT).update({ where: { id: g.grantId }, data: { revokedAt: new Date() } });
    expect(await commandOf(id)).toMatchObject({ status: 'pending' });
    expect((await request().put('/api/me/mcp-sharing').set(as(u.token)).send({ enabled: false })).status).toBe(200);
    // Read straight from the table, with no list or result in between
    expect(await commandOf(id)).toMatchObject({ status: 'refused', refusal: 'invalid' });
    expect((await rowOf(id)).liveStatus).toBe('refused');
  });

  it('a banned user’s pending commands are not returned or applied, and are refused invalid', async () => {
    const { u, g, s } = await inWorkout('Ben Bannedlive');
    const a = await doLater(g);
    const b = await doLater(g);
    // Straight in the database: no middleware revokes the grant
    await q('plugin::end-users.user').update({ where: { id: u.id }, data: { banned: true } });
    try {
      expect(await markCommand(getStrapi(), u.id, a, { status: 'applied' })).toEqual({ clientId: a, status: 'refused', refusal: 'invalid' });
      expect(await pendingCommands(getStrapi(), u.id, s.sessionClientId)).toEqual([]);
      expect(await commandOf(b)).toMatchObject({ status: 'refused', refusal: 'invalid' });
      expect((await rowOf(b)).liveStatus).toBe('refused');
    } finally {
      await q('plugin::end-users.user').update({ where: { id: u.id }, data: { banned: false } });
    }
  });

  it('a demoted user’s pending commands are refused invalid', async () => {
    const { u, g, s } = await inWorkout('Dan Demotedlive');
    const id = await doLater(g);
    const pending = await q('plugin::end-users.role').findOne({ where: { name: 'Pending' } });
    const member = await q('plugin::end-users.role').findOne({ where: { name: 'Member' } });
    await q('plugin::end-users.user').update({ where: { id: u.id }, data: { roles: [pending.id] } });
    try {
      expect(await refuseDeadGrantCommands(getStrapi(), u.id)).toBe(1);
      expect(await pendingCommands(getStrapi(), u.id, s.sessionClientId)).toEqual([]);
      expect(await commandOf(id)).toMatchObject({ status: 'refused', refusal: 'invalid' });
      expect((await rowOf(id)).liveStatus).toBe('refused');
    } finally {
      await q('plugin::end-users.user').update({ where: { id: u.id }, data: { roles: [member.id] } });
    }
  });
});
