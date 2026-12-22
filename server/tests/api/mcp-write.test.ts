/**
 * M7b slice 2a: the connector's insert-only write tools, `log_weight` and `mark_day_off`, with the
 * server-owned marker, the change log, the daily write caps and the audit
 * (docs/contracts/mcp-write.md §4–§7; the C1, C2, C5, C6 and C7 tests of §8 that these cover).
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { ownedWriters, writerMethods, zonedNoon, writeDate } from '../../src/lib/mcp-write';
import { offWrite } from '../../src/lib/mcp-tool-areas';
import { localDateOf } from '../../src/shared/dates';
import { defaultConfig } from '../../src/plugins/end-users-mcp/server/config';
import { hashToken, type AccessGrant } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, shareWithApps } from '../helpers/users';

const HOST = 'localhost:1337';
const MCP = '/api/fitness/mcp';
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const GRANT = 'plugin::end-users-mcp.mcp-grant';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const CHANGE = 'api::mcp-change.mcp-change';
const WEIGHT = 'api::weight-entry.weight-entry';
const DAY_OFF = 'api::day-off.day-off';
const BOTH = 'nokaru.read nokaru.write';
const WRITE_ALL = { meals: 'write', weights: 'write', days_off: 'write', gym: 'read', checkins: 'read', steps: 'read', water: 'read', targets: 'read', health_connect: 'none', hurt_reports: 'none' };

const q = (uid: string) => getStrapi().db.query(uid);
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

type User = { id: number; documentId: string; token: string; tz: string };

async function seed(name: string, timezone = 'UTC'): Promise<User> {
  const made = await createUser({ role: 'Member', name });
  const row = await q('plugin::end-users.user').findOne({ where: { documentId: made.documentId } });
  await shareWithApps(made.documentId);
  const profile = { heightCm: 170, birthDate: '1990-01-01', sex: 'male', activityLevel: 'sedentary', goalWeightKg: 70, startWeightKg: 74, startDate: '2026-01-01', units: 'metric', timezone, theme: 'dark' };
  expect((await request().put('/api/me/profile').set(as(made.token)).send({ data: profile })).status).toBe(200);
  return { id: row.id as number, documentId: made.documentId, token: made.token, tz: timezone };
}

/** A live grant with `areas` and an access token of `scope` for it. */
async function issue(u: User, areas: Record<string, string> | null, scope = BOTH, clientHost = 'claude.ai') {
  const grant = await q(GRANT).create({ data: { user: u.id, clientId: CLIENT, clientHost, scope, includeHealthConnect: false, areas, ceiling: areas } });
  const raw = randomBytes(32).toString('base64url');
  await q('plugin::end-users-mcp.mcp-token').create({
    data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: grant.id, clientId: CLIENT, resource: `http://${HOST}${MCP}`, scope, expiresAt: new Date(Date.now() + 3600_000) },
  });
  return { raw, grantId: grant.id as number };
}

const rpc = async (token: string, method: string, params: Record<string, unknown> = {}, name?: string) => {
  const req = request()
    .post(MCP)
    .set('Host', HOST)
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('MCP-Protocol-Version', '2026-07-28')
    .set('Mcp-Method', method);
  if (name) req.set('Mcp-Name', name);
  const res = await req.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }));
  expect(res.status).toBe(200);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- read loosely
  return JSON.parse(res.text) as { result?: any; error?: { message: string } };
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- read loosely
const listTools = async (token: string) => (await rpc(token, 'tools/list')).result.tools as Array<{ name: string; annotations: any }>;
const call = (token: string, name: string, args: Record<string, unknown>) => rpc(token, 'tools/call', { name, arguments: args }, name);
const ok = (answer: Awaited<ReturnType<typeof rpc>>) => {
  expect(answer.result?.isError).toBeFalsy();
  return answer.result.structuredContent;
};
const errorText = (answer: Awaited<ReturnType<typeof rpc>>): string => {
  if (answer.error) return answer.error.message;
  expect(answer.result?.isError).toBe(true);
  return answer.result.content[0].text as string;
};

const liveOf = async (uid: string, u: User) => q(uid).findMany({ where: { owner: { id: u.id }, deletedAt: null }, orderBy: { id: 'asc' } });
const writesOf = (grantId: number) => q(AUDIT).findMany({ where: { grantId, write: true }, orderBy: { id: 'asc' } });

let alice: User;
let bob: User;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  alice = await seed('Write Alice');
  bob = await seed('Write Bob');
});
afterAll(async () => {
  await teardownStrapi();
});

describe('write tools follow the scope and the levels (C1, req. 1 and 4)', () => {
  it('listed with write: the write tools, with their annotations', async () => {
    const { raw } = await issue(alice, WRITE_ALL);
    const tools = await listTools(raw);
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const name of ['log_weight', 'mark_day_off']) {
      expect(byName[name]).toBeDefined();
      expect(byName[name].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    }
    // A read tool's stay read-only
    expect(byName.get_weights.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });

  it.each([
    ['weights at read', { ...WRITE_ALL, weights: 'read' }, BOTH],
    ['weights at none', { ...WRITE_ALL, weights: 'none' }, BOTH],
    ['a legacy grant', null, 'nokaru.read'],
  ])('%s: log_weight is listed, and called it is area_off, changes nothing, and counts (audited area_off)', async (_name, areas, scope) => {
    const { raw, grantId } = await issue(alice, areas as Record<string, string> | null, scope);
    expect((await listTools(raw)).map((t) => t.name)).toContain('log_weight');
    const before = (await liveOf(WEIGHT, alice)).length;
    const answer = await call(raw, 'log_weight', { clientId: randomUUID(), kg: 64 });
    expect(answer.result.isError).toBe(true);
    expect(answer.result.structuredContent).toEqual({ say: offWrite('weights'), status: 'area_off', area: 'weights' });
    expect(errorText(answer)).toBe(offWrite('weights'));
    expect((await liveOf(WEIGHT, alice)).length).toBe(before);
    // mcp-one-connector.md §4: an off write counts against the caps like an allowed one; its row holds ids only
    const rows = await writesOf(grantId);
    expect(rows.map((r) => r.status)).toEqual(['area_off']);
    expect(rows[0].entryDocumentId).toBeNull();
  });

  it('the token’s scopes don’t decide (mcp-one-connector.md §2): a read-only token sees and runs log_weight once the app turns weights to write', async () => {
    const { raw, grantId } = await issue(alice, WRITE_ALL, 'nokaru.read');
    expect((await listTools(raw)).map((t) => t.name)).toContain('log_weight');
    const before = (await liveOf(WEIGHT, alice)).length;
    ok(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 64 }));
    expect((await liveOf(WEIGHT, alice)).length).toBe(before + 1);
    expect(await writesOf(grantId)).toHaveLength(1);
  });

  it('a downgrade in the app reaches a live token on its next call', async () => {
    const { raw, grantId } = await issue(alice, WRITE_ALL);
    const before = (await liveOf(DAY_OFF, alice)).length;
    await q(GRANT).update({ where: { id: grantId }, data: { areas: { ...WRITE_ALL, days_off: 'read' } } });
    expect((await listTools(raw)).map((t) => t.name)).toContain('mark_day_off');
    expect(errorText(await call(raw, 'mark_day_off', { clientId: randomUUID(), localDate: localDateOf(new Date(), 'UTC') }))).toBe(offWrite('days_off'));
    expect((await liveOf(DAY_OFF, alice)).length).toBe(before);
  });

  it('a revoke kills a write token', async () => {
    const { raw, grantId } = await issue(alice, WRITE_ALL);
    await getStrapi().plugin('end-users-mcp').service('oauth').revokeGrant(grantId);
    const res = await request().post(MCP).set('Host', HOST).set('Authorization', `Bearer ${raw}`).set('Accept', 'application/json, text/event-stream').set('Content-Type', 'application/json').send('{}');
    expect(res.status).toBe(401);
  });
});

describe('log_weight (req. 11, 14, dates)', () => {
  it('adds a weigh-in with the marker, a change-log row (no snapshot) and an audit row of ids only', async () => {
    const u = await seed('Log Weight');
    const { raw, grantId } = await issue(u, WRITE_ALL, BOTH, 'claude.ai');
    const clientId = randomUUID();
    const out = ok(await call(raw, 'log_weight', { clientId, kg: 65.25 }));
    expect(out).toEqual({ documentId: expect.any(String), clientId, date: localDateOf(new Date(), 'UTC'), status: 'created' });
    const [row] = await liveOf(WEIGHT, u);
    expect(row).toMatchObject({ documentId: out.documentId, clientId, weightKg: 65.25, source: 'manual', addedBy: 'mcp', lastEditedBy: null, byClient: 'claude.ai' });
    const change = await q(CHANGE).findOne({ where: { entryDocumentId: out.documentId }, populate: { owner: { select: ['id'] } } });
    expect(change).toMatchObject({ grantId, tool: 'log_weight', type: 'weight', entryClientId: clientId, byClient: 'claude.ai', snapshot: null, undoneAt: null });
    expect(change.owner.id).toBe(u.id);
    expect(new Date(change.entryUpdatedAt).getTime()).toBe(new Date(row.updatedAt).getTime());
    const [audit] = await writesOf(grantId);
    expect(audit).toMatchObject({ tool: 'log_weight', status: 'ok', entryDocumentId: out.documentId, grantId });
    // C7: the audit carries no numbers or text
    expect(JSON.stringify(audit)).not.toContain('65.25');
  });

  it('a retry with the same clientId answers the first entry and never updates it', async () => {
    const u = await seed('Retry Weight');
    const { raw } = await issue(u, WRITE_ALL);
    const clientId = randomUUID();
    const first = ok(await call(raw, 'log_weight', { clientId, kg: 64 }));
    const again = ok(await call(raw, 'log_weight', { clientId, kg: 72 }));
    expect(again).toEqual({ ...first, status: 'existing' });
    const rows = await liveOf(WEIGHT, u);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].weightKg)).toBe(64);
  });

  it('a clientId of another type, of another user, or of a deleted entry: the same refusal, nothing written', async () => {
    const u = await seed('Taken Ids');
    const { raw } = await issue(u, WRITE_ALL);
    const offId = randomUUID();
    ok(await call(raw, 'mark_day_off', { clientId: offId, localDate: shift(localDateOf(new Date(), 'UTC'), -3) }));
    const bobsId = randomUUID();
    await q(WEIGHT).create({ data: { owner: bob.id, clientId: bobsId, localDate: '2026-01-01', measuredAt: new Date(), weightKg: 70, source: 'manual' } });
    const goneId = randomUUID();
    await q(WEIGHT).create({ data: { owner: u.id, clientId: goneId, localDate: '2026-01-01', measuredAt: new Date(), weightKg: 70, source: 'manual', deletedAt: new Date() } });
    const texts = [];
    for (const clientId of [offId, bobsId, goneId]) texts.push(errorText(await call(raw, 'log_weight', { clientId, kg: 64 })));
    expect(new Set(texts).size).toBe(1);
    expect(texts[0]).toMatch(/already used/);
    expect(await liveOf(WEIGHT, u)).toHaveLength(0);
  });

  it('refuses a second weigh-in on a date that has one it can see; one it can’t see (Health Connect, not shared) doesn’t count', async () => {
    const u = await seed('Same Day');
    const { raw } = await issue(u, WRITE_ALL);
    const day = shift(localDateOf(new Date(), 'UTC'), -2);
    await q(WEIGHT).create({ data: { owner: u.id, clientId: randomUUID(), localDate: day, measuredAt: new Date(), weightKg: 64, source: 'manual' } });
    expect(errorText(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 63, localDate: day }))).toMatch(/already a weigh-in/);
    const hcDay = shift(day, -1);
    await q(WEIGHT).create({ data: { owner: u.id, clientId: randomUUID(), localDate: hcDay, measuredAt: new Date(), weightKg: 64, source: 'health_connect' } });
    ok(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 63, localDate: hcDay }));
  });

  it('dates are the user’s: never in the future, at most 30 days back; a bad value is refused; nothing is written', async () => {
    const east = await seed('Kiritimati', 'Pacific/Kiritimati');
    const west = await seed('Pago Pago', 'Pacific/Pago_Pago');
    const eastToday = localDateOf(new Date(), east.tz);
    const westToday = localDateOf(new Date(), west.tz);
    // UTC+14 and UTC−11 are 25 hours apart: their dates always differ
    expect(eastToday > westToday).toBe(true);
    const e = await issue(east, WRITE_ALL);
    const w = await issue(west, WRITE_ALL);
    expect(errorText(await call(w.raw, 'log_weight', { clientId: randomUUID(), kg: 64, localDate: eastToday }))).toMatch(/future/);
    ok(await call(e.raw, 'log_weight', { clientId: randomUUID(), kg: 64, localDate: westToday }));
    ok(await call(e.raw, 'log_weight', { clientId: randomUUID(), kg: 64, localDate: shift(eastToday, -30) }));
    expect(errorText(await call(e.raw, 'log_weight', { clientId: randomUUID(), kg: 64, localDate: shift(eastToday, -31) }))).toMatch(/30 days/);
    expect(errorText(await call(e.raw, 'mark_day_off', { clientId: randomUUID(), localDate: shift(eastToday, 1) }))).toMatch(/future/);
    expect(errorText(await call(e.raw, 'log_weight', { clientId: randomUUID(), kg: 64, localDate: '2026-02-30' }))).toMatch(/real date/);
    expect(await liveOf(WEIGHT, west)).toHaveLength(0);
    expect(await liveOf(WEIGHT, east)).toHaveLength(2);
  });

  it('a past weigh-in is at noon of its day in the user’s zone; today’s is now', () => {
    expect(localDateOf(zonedNoon('2026-03-08', 'America/Chicago'), 'America/Chicago')).toBe('2026-03-08');
    expect(zonedNoon('2026-06-01', 'Pacific/Kiritimati').toISOString()).toBe('2026-05-31T22:00:00.000Z');
    expect(writeDate(undefined, 'UTC', new Date('2026-06-01T10:00:00Z'))).toBe('2026-06-01');
  });

  it('a value the app’s schema refuses (an impossible weight) is refused, and nothing is written', async () => {
    const u = await seed('Bad Kg');
    const { raw } = await issue(u, WRITE_ALL);
    expect(errorText(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 5 }))).toMatch(/isn't valid/);
    expect(await liveOf(WEIGHT, u)).toHaveLength(0);
  });
});

describe('mark_day_off (req. 11, 14)', () => {
  it('marks a day off with the marker; the same date again is refused; a retry answers the first', async () => {
    const u = await seed('Day Off');
    const { raw } = await issue(u, WRITE_ALL);
    const day = shift(localDateOf(new Date(), 'UTC'), -1);
    const clientId = randomUUID();
    const out = ok(await call(raw, 'mark_day_off', { clientId, localDate: day }));
    expect(out).toMatchObject({ clientId, date: day, status: 'created' });
    expect(ok(await call(raw, 'mark_day_off', { clientId, localDate: day }))).toMatchObject({ documentId: out.documentId, status: 'existing' });
    expect(errorText(await call(raw, 'mark_day_off', { clientId: randomUUID(), localDate: day }))).toMatch(/already a day off/);
    const rows = await liveOf(DAY_OFF, u);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ addedBy: 'mcp', byClient: 'claude.ai', lastEditedBy: null });
  });
});

describe('insert-only (req. 11)', () => {
  it('no writer can update or delete a weigh-in, a day off or a drink of water', () => {
    const methods = writerMethods();
    expect(methods.sort()).toEqual(
      // mcp-food-tools.md: usuals and My foods
      ['createFood', 'createRecipe', 'deleteFood', 'deleteMeal', 'deleteRecipe', 'deleteUsual', 'logFood', 'logMeal', 'logUsual', 'logWater', 'logWeight', 'markDayOff',
        // mcp-plan-break.md §3: it writes planned breaks (pauses), never a day off
        'planBreak',
        'saveUsual', 'setPushupRung', 'setRecipeFavorite', 'setRecipeHidden', 'setSetupNote', 'tagDay', 'untagDay', 'updateFood', 'updateMeal', 'updateRecipe', 'updateUsual'].sort()
    );
    for (const m of methods) expect(m).not.toMatch(/^(update|delete|remove|edit|patch|set|restore|undo|upsert).*(Weight|WeighIn|DayOff|DaysOff|Water|Drink)/i);
  });

  it('a tool gets only its own writer; an unknown tool gets none', () => {
    const grant = { userId: 1, userDocumentId: 'x', grantId: 1, clientId: CLIENT, clientHost: 'claude.ai', scope: [], includeHealthConnect: false, areas: WRITE_ALL } as AccessGrant;
    const factory = ownedWriters(getStrapi());
    expect(Object.keys(factory(grant, 'log_weight'))).toEqual(['logWeight']);
    expect(Object.keys(factory(grant, 'mark_day_off'))).toEqual(['markDayOff']);
    expect(Object.keys(factory(grant, 'get_weights'))).toEqual([]);
    expect(Object.isFrozen(factory(grant, 'log_weight'))).toBe(true);
  });
});

describe('daily write caps (C5, req. 15)', () => {
  afterEach(() => getStrapi().config.set('plugin::end-users-mcp.writeCaps', defaultConfig.writeCaps));

  it('the defaults are the owner’s numbers: 50 a day per grant, 100 per user', () => {
    expect(defaultConfig.writeCaps).toEqual({ perGrantPerDay: 50, perUserPerDay: 100 });
  });

  it('per grant: every attempt counts (one refused by validation too); past the cap a 429 tool error that writes nothing and doesn’t count', async () => {
    getStrapi().config.set('plugin::end-users-mcp.writeCaps', { perGrantPerDay: 3, perUserPerDay: 100 });
    const u = await seed('Grant Cap');
    const { raw, grantId } = await issue(u, WRITE_ALL);
    ok(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 64 }));
    errorText(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 5 }));
    errorText(await call(raw, 'mark_day_off', { clientId: randomUUID(), localDate: '2001-01-01' }));
    const capped = errorText(await call(raw, 'mark_day_off', { clientId: randomUUID(), localDate: localDateOf(new Date(), 'UTC') }));
    expect(capped).toMatch(/429/);
    expect(await liveOf(DAY_OFF, u)).toHaveLength(0);
    expect((await writesOf(grantId)).map((r) => r.status)).toEqual(['ok', 'invalid_input', 'invalid_input']);
    expect(await q(AUDIT).count({ where: { grantId, status: 'capped' } })).toBe(1);
    // Another grant of the same user still has its own allowance
    const other = await issue(u, WRITE_ALL);
    ok(await call(other.raw, 'mark_day_off', { clientId: randomUUID(), localDate: localDateOf(new Date(), 'UTC') }));
  });

  it('per user across grants: the next grant can’t multiply the allowance', async () => {
    getStrapi().config.set('plugin::end-users-mcp.writeCaps', { perGrantPerDay: 3, perUserPerDay: 4 });
    const u = await seed('User Cap');
    const a = await issue(u, WRITE_ALL);
    const b = await issue(u, WRITE_ALL);
    for (let i = 0; i < 3; i++) errorText(await call(a.raw, 'log_weight', { clientId: randomUUID(), kg: 1 }));
    errorText(await call(b.raw, 'log_weight', { clientId: randomUUID(), kg: 1 }));
    expect(errorText(await call(b.raw, 'log_weight', { clientId: randomUUID(), kg: 64 }))).toMatch(/429/);
    expect(await liveOf(WEIGHT, u)).toHaveLength(0);
  });

  it('the count resets at 00:00 UTC', async () => {
    getStrapi().config.set('plugin::end-users-mcp.writeCaps', { perGrantPerDay: 2, perUserPerDay: 100 });
    const u = await seed('Cap Reset');
    const { raw, grantId } = await issue(u, WRITE_ALL);
    for (let i = 0; i < 2; i++) errorText(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 1 }));
    expect(errorText(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 1 }))).toMatch(/429/);
    // Yesterday's attempts (UTC) no longer count
    const midnight = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    await q(AUDIT).updateMany({ where: { grantId }, data: { createdAt: new Date(midnight.getTime() - 1000) } });
    ok(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 64 }));
  });

  it('concurrent calls can’t pass a cap', async () => {
    getStrapi().config.set('plugin::end-users-mcp.writeCaps', { perGrantPerDay: 3, perUserPerDay: 100 });
    const u = await seed('Cap Race');
    const { raw, grantId } = await issue(u, WRITE_ALL);
    const answers = await Promise.all(Array.from({ length: 8 }, () => call(raw, 'log_weight', { clientId: randomUUID(), kg: 1 })));
    expect(answers.filter((a) => /429/.test(errorText(a)))).toHaveLength(5);
    expect(await writesOf(grantId)).toHaveLength(3);
  });
});

describe('the marker is server-owned (C6, req. 18 and 21)', () => {
  const MARKER = { addedBy: 'mcp', lastEditedBy: 'mcp', byClient: 'evil.example' };

  it.each([
    ['weight-entries', { measuredAt: new Date().toISOString(), localDate: '2026-02-01', weightKg: 64, source: 'manual', externalId: null }],
    ['day-offs', { localDate: '2026-02-02', note: null }],
    ['water-entries', { loggedAt: new Date().toISOString(), localDate: '2026-02-04', amountMl: 250, source: 'manual' }],
    ['meal-entries', { localDate: '2026-02-03', eatenAt: new Date().toISOString(), slot: 'lunch', description: 'Soup', calories: 300, proteinG: 10, source: 'manual', items: [] }],
  ])('the app’s create and update (the sync push, an outbox replay) can’t set the marker on %s', async (path, data) => {
    const u = await seed(`Marker ${path}`);
    const clientId = randomUUID();
    const created = await request().post(`/api/${path}`).set(as(u.token)).send({ data: { clientId, ...data, ...MARKER } });
    expect(created.status).toBe(201);
    const id = created.body.data.documentId;
    expect(created.body.data).toMatchObject({ addedBy: null, lastEditedBy: null, byClient: null });
    const updated = await request().put(`/api/${path}/${id}`).set(as(u.token)).send({ data: { ...MARKER } });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({ addedBy: null, lastEditedBy: null, byClient: null });
    // A replay of the same create changes nothing either
    await request().post(`/api/${path}`).set(as(u.token)).send({ data: { clientId, ...data, ...MARKER } });
    const uid = { 'weight-entries': WEIGHT, 'day-offs': DAY_OFF, 'meal-entries': 'api::meal-entry.meal-entry', 'water-entries': 'api::water-entry.water-entry' }[path] as string;
    const stored = await q(uid).findOne({ where: { clientId } });
    expect(stored).toMatchObject({ addedBy: null, lastEditedBy: null, byClient: null });
  });

  it('the marker comes down on the pulls; an app edit clears lastEditedBy and keeps addedBy', async () => {
    const u = await seed('Marker Pull');
    const { raw } = await issue(u, WRITE_ALL);
    const out = ok(await call(raw, 'log_weight', { clientId: randomUUID(), kg: 64 }));
    // As an MCP edit would leave it (slice 2b's update_meal sets it on meals)
    await q(WEIGHT).update({ where: { documentId: out.documentId }, data: { lastEditedBy: 'mcp' } });
    const pulled = await request().get('/api/weight-entries').set(as(u.token));
    expect(pulled.status).toBe(200);
    expect(pulled.body.data.find((r: { documentId: string }) => r.documentId === out.documentId)).toMatchObject({ addedBy: 'mcp', lastEditedBy: 'mcp', byClient: 'claude.ai' });
    const edited = await request().put(`/api/weight-entries/${out.documentId}`).set(as(u.token)).send({ data: { weightKg: 63.5 } });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ addedBy: 'mcp', lastEditedBy: null, byClient: 'claude.ai' });
    // The change log and the audit stay
    expect(await q(CHANGE).count({ where: { entryDocumentId: out.documentId } })).toBe(1);
  });
});

describe('private tables (security E)', () => {
  it.each(['/api/mcp-changes', '/api/mcp-audits', '/api/mcp-change', '/api/mcp-audit'])('%s is not served', async (path) => {
    const res = await request().get(path).set(as(alice.token));
    expect([403, 404]).toContain(res.status);
  });
});
