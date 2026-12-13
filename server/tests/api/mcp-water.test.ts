/**
 * Water over the connector (docs/reference/food-ideas.md, MCP parity; docs/contracts/mcp-write.md
 * §1, §4, §6): `list_water` at `water: read`, and `log_water` at `water: write`, an insert marked,
 * logged and undoable as a weigh-in. A grant stored at `water: read` (every one before this) and a
 * legacy grant can't log water.
 */
import { randomUUID } from 'node:crypto';

import { effectiveAreas, legacyAreas } from '../../src/lib/mcp-areas';
import { offRead, offWrite } from '../../src/lib/mcp-tool-areas';
import { MAX_WATER_ENTRIES_PER_DAY } from '../../src/shared/schemas';
import { localDateOf } from '../../src/shared/dates';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';
import { WRITE_ALL, callTool, errorOf, issueGrant, listTools, okOf, q, seedUser, shift, type McpUser } from '../helpers/mcp';

const WATER = 'api::water-entry.water-entry';
const CHANGE = 'api::mcp-change.mcp-change';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const WATER_WRITE = { ...WRITE_ALL, water: 'write' };
const today = () => localDateOf(new Date(), 'UTC');

const liveOf = (u: McpUser) => q(WATER).findMany({ where: { owner: { id: u.id }, deletedAt: null }, orderBy: { id: 'asc' } });
const drink = (u: McpUser, over: Record<string, unknown> = {}) =>
  q(WATER).create({ data: { owner: u.id, clientId: randomUUID(), localDate: today(), loggedAt: new Date(), amountMl: 250, source: 'manual', ...over } });
const changes = (u: McpUser, query = '') => request().get(`/api/me/claude-changes${query}`).set(as(u.token));

let bob: McpUser;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  bob = await seedUser('Water Bob');
});
afterAll(async () => {
  await teardownStrapi();
});

describe('the water area and its tools follow the levels', () => {
  it('water is writable, and a grant stored at read stays at read; a legacy grant has no water at all', () => {
    expect(effectiveAreas({ water: 'write' }, false).water).toBe('write');
    expect(effectiveAreas({ water: 'read' }, false).water).toBe('read');
    expect(legacyAreas(true).water).toBeUndefined();
    // Never on the gym connector
    expect(effectiveAreas({ water: 'write' }, false, 'gym').water).toBeUndefined();
  });

  it.each([
    ['water at write', WATER_WRITE, ['list_water', 'log_water']],
    ['water at read (every grant before this)', WRITE_ALL, ['list_water']],
    ['water at none', { ...WRITE_ALL, water: 'none' }, []],
    ['a legacy grant', null, []],
  ])('%s: both water tools are listed; exactly the allowed ones run, the rest answer area_off', async (_label, areas, expected) => {
    const u = await seedUser(`Levels ${_label}`);
    const { raw } = await issueGrant(u, areas as Record<string, string> | null, areas ? undefined : 'nokaru.read');
    const names = (await listTools(raw)).map((t) => t.name).filter((n) => n.includes('water'));
    expect(names.sort()).toEqual(['list_water', 'log_water']);
    const runs: string[] = [];
    const list = (await callTool(raw, 'list_water', { from: today(), to: today() })).result;
    if (list.isError) expect(list.structuredContent).toEqual({ say: offRead('water'), status: 'area_off', area: 'water' });
    else runs.push('list_water');
    const log = (await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250 })).result;
    if (log.isError) expect(log.structuredContent).toEqual({ say: offWrite('water'), status: 'area_off', area: 'water' });
    else runs.push('log_water');
    expect(runs).toEqual(expected);
    expect(await liveOf(u)).toHaveLength((expected as string[]).includes('log_water') ? 1 : 0);
  });

  it.each([
    ['water at read', WRITE_ALL, undefined],
    ['a legacy grant', null, 'nokaru.read'],
  ])('%s: log_water is area_off, writes nothing, and counts (audited area_off, no entry)', async (_label, areas, scope) => {
    const u = await seedUser(`Refused ${_label}`);
    const { raw, grantId } = await issueGrant(u, areas as Record<string, string> | null, scope);
    expect(errorOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250 }))).toBe(offWrite('water'));
    expect(await liveOf(u)).toHaveLength(0);
    const rows = await q(AUDIT).findMany({ where: { grantId, write: true } });
    expect(rows.map((r: { status: string; entryDocumentId: string | null }) => [r.status, r.entryDocumentId])).toEqual([['area_off', null]]);
  });

  it('the annotations: list_water is read-only; log_water is an idempotent, non-destructive write', async () => {
    const u = await seedUser('Annotations');
    const { raw } = await issueGrant(u, WATER_WRITE);
    const byName = Object.fromEntries((await listTools(raw)).map((t) => [t.name, t]));
    expect(byName.list_water.annotations).toMatchObject({ readOnlyHint: true });
    expect(byName.log_water.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
  });
});

describe('list_water', () => {
  it('the caller’s own live drinks in the range, with local times and day totals; the goal with targets', async () => {
    const u = await seedUser('List Water', 'America/Chicago');
    const day = localDateOf(new Date(), u.tz);
    await drink(u, { localDate: day, loggedAt: new Date(`${day}T14:30:00Z`), amountMl: 250 });
    await drink(u, { localDate: day, loggedAt: new Date(`${day}T16:00:00Z`), amountMl: 499.8 });
    await drink(u, { localDate: day, amountMl: 900, deletedAt: new Date() });
    await drink(u, { localDate: shift(day, -40), amountMl: 300 });
    await drink(bob, { localDate: day, amountMl: 777 });
    expect((await request().patch('/api/me/profile').set(as(u.token)).send({ waterGoalMl: 2500 })).status).toBe(200);
    const { raw } = await issueGrant(u, WRITE_ALL);
    const out = okOf(await callTool(raw, 'list_water', { from: shift(day, -1), to: day }));
    expect(out.units).toBe('metric');
    expect(out.goalMl).toBe(2500);
    expect(out.days).toEqual([
      { date: shift(day, -1), totalMl: 0, drinks: 0 },
      { date: day, totalMl: 749.8, drinks: 2 },
    ]);
    expect(out.entries).toEqual([
      { date: day, time: expect.stringMatching(/^\d{2}:\d{2}$/), amountMl: 250 },
      { date: day, time: expect.stringMatching(/^\d{2}:\d{2}$/), amountMl: 499.8 },
    ]);
    expect(JSON.stringify(out)).not.toContain('777');
  });

  it('without the targets area the goal is left out (absent), and the rest is unchanged', async () => {
    const u = await seedUser('No Targets');
    await drink(u);
    const { raw } = await issueGrant(u, { ...WRITE_ALL, targets: 'none' });
    const out = okOf(await callTool(raw, 'list_water', { from: today(), to: today() }));
    expect('goalMl' in out).toBe(false);
    expect(out.days).toEqual([{ date: today(), totalMl: 250, drinks: 1 }]);
  });

  it('a goal the user never saved is null', async () => {
    const u = await seedUser('No Goal');
    const { raw } = await issueGrant(u, WRITE_ALL);
    expect(okOf(await callTool(raw, 'list_water', { from: today(), to: today() })).goalMl).toBeNull();
  });

  it('at most 31 days; a reversed range is refused', async () => {
    const u = await seedUser('Range');
    const { raw } = await issueGrant(u, WRITE_ALL);
    expect(errorOf(await callTool(raw, 'list_water', { from: shift(today(), -31), to: today() }))).toMatch(/at most 31 days/);
    expect(errorOf(await callTool(raw, 'list_water', { from: today(), to: shift(today(), -1) }))).toMatch(/on or after/);
  });
});

describe('log_water', () => {
  it('adds a drink with the marker, a change-log row (no snapshot) and an audit row of ids only', async () => {
    const u = await seedUser('Log Water');
    const { raw, grantId } = await issueGrant(u, WATER_WRITE);
    const clientId = randomUUID();
    const out = okOf(await callTool(raw, 'log_water', { clientId, amountMl: 354.9 }));
    expect(out).toEqual({ documentId: expect.any(String), clientId, date: today(), status: 'created', amountMl: 354.9 });
    const [row] = await liveOf(u);
    expect(row).toMatchObject({ documentId: out.documentId, clientId, localDate: today(), amountMl: 354.9, source: 'manual', timeZone: 'UTC', addedBy: 'mcp', lastEditedBy: null, byClient: 'claude.ai' });
    const change = await q(CHANGE).findOne({ where: { entryDocumentId: out.documentId } });
    expect(change).toMatchObject({ grantId, tool: 'log_water', type: 'water', entryClientId: clientId, snapshot: null, undoneAt: null });
    const audit = await q(AUDIT).findOne({ where: { grantId, write: true } });
    expect(audit).toMatchObject({ tool: 'log_water', status: 'ok', entryDocumentId: out.documentId });
    expect(JSON.stringify(audit)).not.toContain('354.9');
  });

  it('a retry with the same clientId answers the first drink and never updates it; another type’s id is refused', async () => {
    const u = await seedUser('Retry Water');
    const { raw } = await issueGrant(u, WATER_WRITE);
    const clientId = randomUUID();
    const first = okOf(await callTool(raw, 'log_water', { clientId, amountMl: 250 }));
    expect(okOf(await callTool(raw, 'log_water', { clientId, amountMl: 999 }))).toEqual({ ...first, status: 'existing', amountMl: null });
    const rows = await liveOf(u);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amountMl)).toBe(250);
    const weighIn = randomUUID();
    okOf(await callTool(raw, 'log_weight', { clientId: weighIn, kg: 64 }));
    expect(errorOf(await callTool(raw, 'log_water', { clientId: weighIn, amountMl: 250 }))).toMatch(/already used/);
  });

  it.each([[0], [-5], [5000.1], [250.25]])('an amount the app’s schema refuses (%s) writes nothing', async (amountMl) => {
    const u = await seedUser(`Bad Amount ${amountMl}`);
    const { raw } = await issueGrant(u, WATER_WRITE);
    expect(errorOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl }))).toMatch(/above 0 and at most 5000 ml/);
    expect(await liveOf(u)).toHaveLength(0);
  });

  it('dates: at most 30 days back, never the future; a past day’s drink is at its noon', async () => {
    const u = await seedUser('Water Dates');
    const { raw } = await issueGrant(u, WATER_WRITE);
    expect(errorOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250, localDate: shift(today(), 1) }))).toMatch(/future/);
    expect(errorOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250, localDate: shift(today(), -31) }))).toMatch(/30 days/);
    const past = shift(today(), -30);
    okOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250, localDate: past }));
    const [row] = await liveOf(u);
    expect(row.localDate).toBe(past);
    expect(new Date(row.loggedAt).toISOString()).toBe(`${past}T12:00:00.000Z`);
  });

  it(`the app’s ${MAX_WATER_ENTRIES_PER_DAY} a day holds; tombstones don’t count`, async () => {
    const u = await seedUser('Water Cap');
    const day = shift(today(), -1);
    for (let i = 0; i < MAX_WATER_ENTRIES_PER_DAY - 1; i++) await drink(u, { localDate: day, amountMl: 100 });
    await drink(u, { localDate: day, amountMl: 100, deletedAt: new Date() });
    const { raw } = await issueGrant(u, WATER_WRITE);
    okOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250, localDate: day }));
    expect(errorOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250, localDate: day }))).toMatch(/already has 100 drinks/);
    expect(await q(WATER).count({ where: { owner: { id: u.id }, localDate: day, deletedAt: null } })).toBe(MAX_WATER_ENTRIES_PER_DAY);
    // The refused one left no change-log row
    expect(await q(CHANGE).count({ where: { owner: { id: u.id }, type: 'water' } })).toBe(1);
  });
});

describe('in the app: the marker, the history and Undo', () => {
  it('the app’s create and update can’t set the marker; the pull carries it; an app edit clears lastEditedBy', async () => {
    const u = await seedUser('Water Marker');
    const { raw } = await issueGrant(u, WATER_WRITE);
    const out = okOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250 }));
    await q(WATER).update({ where: { documentId: out.documentId }, data: { lastEditedBy: 'mcp' } });
    const pulled = await request().get('/api/water-entries').set(as(u.token));
    expect(pulled.status).toBe(200);
    expect(pulled.body.data.find((r: { documentId: string }) => r.documentId === out.documentId)).toMatchObject({ addedBy: 'mcp', lastEditedBy: 'mcp', byClient: 'claude.ai' });
    const edited = await request().put(`/api/water-entries/${out.documentId}`).set(as(u.token)).send({ data: { amountMl: 300, addedBy: null, byClient: 'evil.example' } });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ amountMl: 300, addedBy: 'mcp', lastEditedBy: null, byClient: 'claude.ai' });
  });

  it('mcpWater: true in app-config announces it', async () => {
    expect((await request().get('/api/app-config')).body.mcpWater).toBe(true);
  });

  it('the history lists water only with include=water, so older apps get the types they know', async () => {
    const u = await seedUser('Water History');
    const { raw } = await issueGrant(u, WATER_WRITE);
    const weight = okOf(await callTool(raw, 'log_weight', { clientId: randomUUID(), kg: 64 }));
    const water = okOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250 }));
    expect((await changes(u)).body.changes.map((c: { documentId: string }) => c.documentId)).toEqual([weight.documentId]);
    for (const query of ['?include=water', '?include=gym,water', '?include=water,gym', '?include=gym,water,recipes', '?include=recipes,water']) {
      const res = await changes(u, query);
      expect(res.status).toBe(200);
      expect(res.body.changes.map((c: { documentId: string }) => c.documentId)).toEqual([water.documentId, weight.documentId]);
      expect(res.body.changes[0]).toMatchObject({ tool: 'log_water', type: 'water', clientId: water.clientId, undoable: true, undoneAt: null });
    }
    for (const query of ['?include=water,water', '?include=water,meal', '?include=WATER', '?include=water&include=gym', '?include=water,recipes,water']) expect((await changes(u, query)).status).toBe(400);
  });

  it('Undo tombstones the drink once; after an app edit it is changed_since', async () => {
    const u = await seedUser('Water Undo');
    const { raw } = await issueGrant(u, WATER_WRITE);
    const out = okOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250 }));
    const [item] = (await changes(u, '?include=water')).body.changes;
    const undone = await request().post(`/api/me/claude-changes/${item.id}/undo`).set(as(u.token)).send({});
    expect(undone.status).toBe(200);
    expect(undone.body.change).toMatchObject({ type: 'water', undoable: false, undoneAt: expect.any(String) });
    expect(await liveOf(u)).toHaveLength(0);
    const again = await request().post(`/api/me/claude-changes/${item.id}/undo`).set(as(u.token)).send({});
    expect(again.status).toBe(409);
    expect(again.body.error.details.code).toBe('already_undone');

    const second = okOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250 }));
    expect(second.documentId).not.toBe(out.documentId);
    expect((await request().put(`/api/water-entries/${second.documentId}`).set(as(u.token)).send({ data: { amountMl: 200 } })).status).toBe(200);
    const [latest] = (await changes(u, '?include=water')).body.changes;
    expect(latest.undoable).toBe(false);
    const refused = await request().post(`/api/me/claude-changes/${latest.id}/undo`).set(as(u.token)).send({});
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.code).toBe('changed_since');
  });

  it('another user can’t see or undo the change', async () => {
    const u = await seedUser('Water Owner');
    const { raw } = await issueGrant(u, WATER_WRITE);
    okOf(await callTool(raw, 'log_water', { clientId: randomUUID(), amountMl: 250 }));
    const [item] = (await changes(u, '?include=water')).body.changes;
    expect((await changes(bob, '?include=water')).body.changes.map((c: { id: number }) => c.id)).not.toContain(item.id);
    expect((await request().post(`/api/me/claude-changes/${item.id}/undo`).set(as(bob.token)).send({})).status).toBe(404);
  });
});
