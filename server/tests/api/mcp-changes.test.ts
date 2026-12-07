/**
 * M7b slice 2c: Claude's changes in the app, `GET /api/me/claude-changes` and Undo, and the 30-day
 * purge (docs/contracts/mcp-write.md requirements 19, 20 and 22; the C6 tests of §8).
 */
import { randomUUID } from 'node:crypto';

import cronTasks from '../../config/cron-tasks';
import { purgeChanges } from '../../src/lib/mcp-changes';
import type { EstimateInput, Estimator } from '../../src/services/estimator';
import { localDateOf } from '../../src/shared/dates';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';
import { WRITE_ALL, callTool, issueGrant, okOf, q, seedUser, shift, type McpUser } from '../helpers/mcp';

const MEAL = 'api::meal-entry.meal-entry';
const WEIGHT = 'api::weight-entry.weight-entry';
const CHANGE = 'api::mcp-change.mcp-change';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const ITEM_KEYS = ['at', 'byClient', 'clientId', 'documentId', 'id', 'tool', 'type', 'undoable', 'undoneAt'];
const today = () => localDateOf(new Date(), 'UTC');

const calls: EstimateInput[] = [];
const fake = {
  model: 'claude-haiku-5-5',
  async estimate(input: EstimateInput) {
    calls.push(input);
    return { status: 'done', items: [{ name: 'Rice', portion: '1 cup', calories: 777, proteinG: 4 }], usage: { inputTokens: 1, outputTokens: 1 } };
  },
} as unknown as Estimator;

const list = (u: McpUser, query = '') => request().get(`/api/me/claude-changes${query}`).set(as(u.token));
const undo = (u: McpUser, id: number | string) => request().post(`/api/me/claude-changes/${id}/undo`).set(as(u.token)).send({});
const mealOf = (u: McpUser, over: Record<string, unknown> = {}) =>
  q(MEAL).create({ data: { owner: u.id, clientId: randomUUID(), localDate: today(), eatenAt: new Date(), slot: 'lunch', description: 'Secret soup', calories: 321, proteinG: 12, source: 'ai', estimateStatus: 'done', items: [], ...over } });

let alice: McpUser;
let bob: McpUser;
let aliceToken: string;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  getStrapi().service('api::estimator.estimator').use(fake);
  alice = await seedUser('Changes Alice');
  bob = await seedUser('Changes Bob');
  aliceToken = (await issueGrant(alice, WRITE_ALL)).raw;
});
afterAll(async () => {
  await teardownStrapi();
});

describe('GET /api/me/claude-changes (req. 22)', () => {
  it('an MCP access token is refused (401), here and on undo', async () => {
    expect((await request().get('/api/me/claude-changes').set('Authorization', `Bearer ${aliceToken}`)).status).toBe(401);
    expect((await request().post('/api/me/claude-changes/1/undo').set('Authorization', `Bearer ${aliceToken}`).send({})).status).toBe(401);
  });

  it('{ changes, nextBefore }: the caller’s own, newest first, each item exactly the listed keys, no entry text or numbers', async () => {
    const u = await seedUser('List Shape');
    const { raw } = await issueGrant(u, WRITE_ALL);
    const weight = okOf(await callTool(raw, 'log_weight', { clientId: randomUUID(), kg: 63.7 }));
    const meal = okOf(await callTool(raw, 'log_meal', { clientId: randomUUID(), text: 'secret rice bowl' }));
    // Bob's never appear
    const b = await issueGrant(bob, WRITE_ALL);
    okOf(await callTool(b.raw, 'log_weight', { clientId: randomUUID(), kg: 70 }));
    const res = await list(u);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['changes', 'nextBefore']);
    expect(res.body.nextBefore).toBeNull();
    expect(res.body.changes.map((c: { documentId: string }) => c.documentId)).toEqual([meal.documentId, weight.documentId]);
    for (const c of res.body.changes) expect(Object.keys(c).sort()).toEqual(ITEM_KEYS);
    expect(res.body.changes[0]).toMatchObject({ tool: 'log_meal', type: 'meal', clientId: meal.clientId, byClient: 'claude.ai', undoable: true, undoneAt: null });
    // The random parts (ids, UUIDs, times) can contain any digits ('8d29777e-…' failed once). Each
    // must have its own shape, so nothing else can hide in it (QA 3); then they're left out of
    // the scan, and no entry text or number may appear anywhere else
    const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    for (const c of res.body.changes) {
      expect(Number.isInteger(c.id) && c.id > 0).toBe(true);
      expect(c.at).toMatch(ISO);
      expect(c.documentId).toMatch(/^[a-z0-9]{24}$/);
      expect(c.clientId === null || UUID.test(c.clientId)).toBe(true);
      expect(c.undoneAt === null || ISO.test(c.undoneAt)).toBe(true);
    }
    const fixedParts = res.body.changes.map((c: Record<string, unknown>) => ({ ...c, id: 0, at: '', documentId: '', clientId: '', undoneAt: null }));
    const text = JSON.stringify({ ...res.body, changes: fixedParts });
    for (const secret of ['secret', 'rice', '777', '63.7', 'snapshot']) expect(text).not.toContain(secret);
  });

  it('pages by ?before= without gaps or repeats; limit is capped at 50; any before value is an ordinary page of the caller’s own rows', async () => {
    const u = await seedUser('Paging');
    const rows = [];
    for (let i = 0; i < 55; i++) rows.push(await q(CHANGE).create({ data: { owner: u.id, grantId: 1, tool: 'log_weight', type: 'weight', entryDocumentId: `w${i}`, entryClientId: null, entryUpdatedAt: new Date() } }));
    const ids = rows.map((r) => r.id).sort((a, b) => b - a);
    const first = (await list(u, '?limit=500')).body;
    expect(first.changes).toHaveLength(50);
    expect(first.nextBefore).toBe(first.changes[49].id);
    const second = (await list(u, `?limit=500&before=${first.nextBefore}`)).body;
    expect(second.nextBefore).toBeNull();
    expect([...first.changes, ...second.changes].map((c: { id: number }) => c.id)).toEqual(ids);
    const small = (await list(u, '?limit=2')).body;
    expect(small.changes.map((c: { id: number }) => c.id)).toEqual(ids.slice(0, 2));
    // Another user's change id, an unknown one, garbage: never a 404 or another user's row
    const bobs = await q(CHANGE).create({ data: { owner: bob.id, grantId: 1, tool: 'log_weight', type: 'weight', entryDocumentId: 'b', entryUpdatedAt: new Date() } });
    const atBobs = await list(u, `?before=${bobs.id}`);
    expect(atBobs.status).toBe(200);
    expect(atBobs.body.changes.map((c: { id: number }) => c.id)).toEqual(ids.filter((id) => id < bobs.id).slice(0, 50));
    expect((await list(u, '?before=999999999')).body.changes.map((c: { id: number }) => c.id)).toEqual(ids.slice(0, 50));
    expect((await list(u, '?before=abc')).status).toBe(200);
  });

  it('a change older than 30 days isn’t listed, can’t be undone, and is purged by the daily cron task', async () => {
    const u = await seedUser('Old Changes');
    const { raw } = await issueGrant(u, WRITE_ALL);
    const out = okOf(await callTool(raw, 'log_weight', { clientId: randomUUID(), kg: 60 }));
    const row = await q(CHANGE).findOne({ where: { entryDocumentId: out.documentId } });
    await q(CHANGE).update({ where: { id: row.id }, data: { createdAt: new Date(Date.now() - 31 * 86_400_000) } });
    expect((await list(u)).body.changes).toEqual([]);
    expect((await undo(u, row.id)).status).toBe(404);
    expect(await purgeChanges(getStrapi())).toBeGreaterThanOrEqual(1);
    expect(await q(CHANGE).count({ where: { id: row.id } })).toBe(0);
    expect((cronTasks as Record<string, { options: { rule: string; tz: string } }>).purgeClaudeChanges.options).toEqual({ rule: '47 3 * * *', tz: 'UTC' });
  });
});

describe('undo (req. 20)', () => {
  it('a create’s undo tombstones the entry; a second undo is 409 already_undone with one effect only', async () => {
    const u = await seedUser('Undo Create');
    const { raw } = await issueGrant(u, WRITE_ALL);
    const out = okOf(await callTool(raw, 'log_weight', { clientId: randomUUID(), kg: 60 }));
    const [change] = (await list(u)).body.changes;
    const res = await undo(u, change.id);
    expect(res.status).toBe(200);
    expect(res.body.change).toMatchObject({ id: change.id, documentId: out.documentId, undoable: false, undoneAt: expect.any(String) });
    expect(Object.keys(res.body.change).sort()).toEqual(ITEM_KEYS);
    const entry = await q(WEIGHT).findOne({ where: { documentId: out.documentId } });
    expect(entry.deletedAt).not.toBeNull();
    const again = await undo(u, change.id);
    expect(again.status).toBe(409);
    expect(again.body.error.details.code).toBe('already_undone');
    expect((await q(WEIGHT).findOne({ where: { documentId: out.documentId } })).updatedAt).toEqual(entry.updatedAt);
    expect((await list(u)).body.changes[0]).toMatchObject({ undoable: false, undoneAt: res.body.change.undoneAt });
    // Audited, ids only
    expect(await q(AUDIT).count({ where: { tool: 'undo', entryDocumentId: out.documentId, status: 'ok' } })).toBe(1);
  });

  it('concurrent undos of one change: one effect, one 200', async () => {
    const u = await seedUser('Undo Race');
    const { raw } = await issueGrant(u, WRITE_ALL);
    okOf(await callTool(raw, 'mark_day_off', { clientId: randomUUID(), localDate: today() }));
    const [change] = (await list(u)).body.changes;
    const statuses = (await Promise.all(Array.from({ length: 5 }, () => undo(u, change.id)))).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409, 409]);
  });

  it('an edit’s undo restores the snapshot exactly, with no model call', async () => {
    const u = await seedUser('Undo Edit');
    const meal = await mealOf(u, { estimateExact: true });
    const before = await q(MEAL).findOne({ where: { id: meal.id } });
    const { raw } = await issueGrant(u, WRITE_ALL);
    okOf(await callTool(raw, 'update_meal', { documentId: meal.documentId, calories: 999, description: 'Changed', slot: 'dinner', eatenAt: `${shift(today(), -1)}T09:00:00Z` }));
    calls.length = 0;
    const [change] = (await list(u)).body.changes;
    expect((await undo(u, change.id)).status).toBe(200);
    const after = await q(MEAL).findOne({ where: { id: meal.id } });
    for (const key of ['calories', 'proteinG', 'description', 'slot', 'localDate', 'estimateExact', 'deletedAt', 'lastEditedBy', 'byClient']) expect([key, after[key]]).toEqual([key, before[key]]);
    expect(new Date(after.eatenAt).getTime()).toBe(new Date(before.eatenAt).getTime());
    expect(calls).toHaveLength(0);
  });

  it('a delete’s undo brings the meal back without its photo (hasPhoto: false)', async () => {
    const u = await seedUser('Undo Delete');
    const meal = await mealOf(u, { hasPhoto: true });
    const { raw } = await issueGrant(u, WRITE_ALL);
    okOf(await callTool(raw, 'delete_meal', { documentId: meal.documentId }));
    const [change] = (await list(u)).body.changes;
    expect(change.undoable).toBe(true);
    expect((await undo(u, change.id)).status).toBe(200);
    expect(await q(MEAL).findOne({ where: { id: meal.id } })).toMatchObject({ deletedAt: null, hasPhoto: false, calories: 321 });
  });

  it('refused (409 changed_since) after a later app edit, by the stored updatedAt; undoable turns false', async () => {
    const u = await seedUser('Undo Changed');
    const { raw } = await issueGrant(u, WRITE_ALL);
    const out = okOf(await callTool(raw, 'log_weight', { clientId: randomUUID(), kg: 60 }));
    expect((await request().put(`/api/weight-entries/${out.documentId}`).set(as(u.token)).send({ data: { weightKg: 61 } })).status).toBe(200);
    const [change] = (await list(u)).body.changes;
    expect(change.undoable).toBe(false);
    const res = await undo(u, change.id);
    expect(res.status).toBe(409);
    expect(res.body.error.details.code).toBe('changed_since');
    expect(await q(WEIGHT).findOne({ where: { documentId: out.documentId } })).toMatchObject({ deletedAt: null, addedBy: 'mcp', lastEditedBy: null });
  });

  it('404: another user’s change, an unknown id, garbage, or a change whose entry is gone; undoable false when the entry is gone', async () => {
    const u = await seedUser('Undo 404');
    const { raw } = await issueGrant(u, WRITE_ALL);
    const out = okOf(await callTool(raw, 'log_weight', { clientId: randomUUID(), kg: 60 }));
    const [change] = (await list(u)).body.changes;
    expect((await undo(bob, change.id)).status).toBe(404);
    expect((await undo(u, 999999999)).status).toBe(404);
    expect((await undo(u, 'abc')).status).toBe(404);
    await q(WEIGHT).delete({ where: { documentId: out.documentId } });
    expect((await list(u)).body.changes[0]).toMatchObject({ id: change.id, undoable: false });
    expect((await undo(u, change.id)).status).toBe(404);
  });

  it('another user’s change is 404 even on an entry the caller could see: the change lookup itself is owner-scoped (QA 1)', async () => {
    const u = await seedUser('Undo Owner Pin');
    const { raw } = await issueGrant(u, WRITE_ALL);
    const out = okOf(await callTool(raw, 'log_weight', { clientId: randomUUID(), kg: 60 }));
    const [change] = (await list(u)).body.changes;
    // Move the entry to the attacker, so only the change row's own owner check can refuse
    const thief = await seedUser('Undo Thief');
    await q(WEIGHT).update({ where: { documentId: out.documentId }, data: { owner: thief.id } });
    expect((await undo(thief, change.id)).status).toBe(404);
    expect((await q(CHANGE).findOne({ where: { id: change.id } })).undoneAt).toBeNull();
  });

  it('an entry deleted for good (the Document Service) takes its changes with it', async () => {
    const u = await seedUser('Hard Delete');
    const { raw } = await issueGrant(u, WRITE_ALL);
    const out = okOf(await callTool(raw, 'log_weight', { clientId: randomUUID(), kg: 60 }));
    expect(await q(CHANGE).count({ where: { entryDocumentId: out.documentId } })).toBe(1);
    await getStrapi().documents(WEIGHT as never).delete({ documentId: out.documentId } as never);
    expect(await q(CHANGE).count({ where: { entryDocumentId: out.documentId } })).toBe(0);
  });
});
