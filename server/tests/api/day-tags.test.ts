/**
 * Day tags (docs/contracts/day-tags.md). The per-user rules (owner, 409 on clientId, tombstones,
 * keyset pull, export and deletion) run for every type in helpers/fixtures.ts TYPES, which lists
 * day-tag; this file covers its own rules (§2), the two areas and the row filter (§4), and the tools.
 */
import { randomUUID } from 'node:crypto';

import { AREA_TABLE, DAY_TAG_WRITES_LIVE, HEALTH_AREAS, areaTableOn, NOT_IN_LEGACY, effectiveAreas, legacyAreas, planAreaChange, startingLevels } from '../../src/lib/mcp-areas';
import { offRead, offWrite } from '../../src/lib/mcp-tool-areas';
import { localDateOf } from '../../src/shared/dates';
import { DayTag } from '../../src/shared/schemas';
import { NEUTRAL_DAY_TAGS } from '../../src/shared/day-tags';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';
import { dayTagWrites } from '../helpers/day-tag-writes';
import { ownedWriters } from '../../src/lib/mcp-write';
import { ownedReaders } from '../../src/lib/owned';
import type { AccessGrant } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { callTool, errorOf, issueGrant, listTools, okOf, q, seedUser, shift, type McpUser } from '../helpers/mcp';

const UID = 'api::day-tag.day-tag';
const CHANGE = 'api::mcp-change.mcp-change';
const PATH = '/api/day-tags';
const today = () => localDateOf(new Date(), 'UTC');

type User = { token: string; documentId: string };
let A: User;
let B: User;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

let day = 0;
/** A fresh date for each test, inside the record-date window around the pinned test today. */
const nextDate = () => shift('2026-09-01', ++day);
const create = (data: Record<string, unknown>, user = A) => request().post(PATH).set(as(user.token)).send({ data: { clientId: randomUUID(), tag: 'travel', ...data } });
const put = (id: string, data: Record<string, unknown>, user = A) => request().put(`${PATH}/${id}`).set(as(user.token)).send({ data });

describe('the day-tags type (§2)', () => {
  it('stored, returned and parsed by the shared schema; unknown keys dropped; never public', async () => {
    const res = await create({ localDate: nextDate(), tag: 'creatine', note: 'a free-text note' });
    expect(res.status).toBe(201);
    expect(DayTag.parse(res.body.data)).toMatchObject({ tag: 'creatine' });
    expect(res.body.data).not.toHaveProperty('note');
    expect((await request().get(PATH)).status).toBe(403);
  });

  it.each([
    ['period (never on the server)', 'period'],
    ['a free-text tag', 'Started a new pill'],
    ['a key in another case', 'Creatine'],
  ])('%s is 400, nothing stored, and the message never echoes the value', async (_n, tag) => {
    const before = await getStrapi().db.query(UID).count({});
    const res = await create({ localDate: nextDate(), tag });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain(tag);
    expect(await getStrapi().db.query(UID).count({})).toBe(before);
  });

  it('one live row per date and tag: 409 with the existing row; another tag, date or user is fine; a tombstone frees it', async () => {
    const date = nextDate();
    const first = (await create({ localDate: date, tag: 'travel' })).body.data;
    const again = await create({ localDate: date, tag: 'travel' });
    expect(again.status).toBe(409);
    expect(again.body.error.details).toEqual({ code: 'already_exists', field: 'tag', documentId: first.documentId, clientId: first.clientId });
    expect((await create({ localDate: date, tag: 'saltyMeal' })).status).toBe(201);
    expect((await create({ localDate: shift(date, 1), tag: 'travel' })).status).toBe(201);
    expect((await create({ localDate: date, tag: 'travel' }, B)).status).toBe(201);
    expect((await put(first.documentId, { deletedAt: new Date().toISOString() })).status).toBe(200);
    const second = await create({ localDate: date, tag: 'travel' });
    expect(second.status).toBe(201);
    // Bringing the first back while the second is live is the same clash
    const back = await put(first.documentId, { deletedAt: null });
    expect(back.status).toBe(409);
    expect(back.body.error.details).toMatchObject({ code: 'already_exists', field: 'tag', documentId: second.body.data.documentId });
  });

  it('the date and key are fixed at create: a change is 400 day_tag_fixed; resending them is fine', async () => {
    const date = nextDate();
    const row = (await create({ localDate: date, tag: 'sore' })).body.data;
    const moved = await put(row.documentId, { localDate: shift(date, 1) });
    expect(moved.status).toBe(400);
    expect(moved.body.error.details).toMatchObject({ code: 'day_tag_fixed', issues: [{ path: ['localDate'] }] });
    const retagged = await put(row.documentId, { tag: 'lateMeal' });
    expect(retagged.status).toBe(400);
    expect(retagged.body.error.details).toMatchObject({ code: 'day_tag_fixed', issues: [{ path: ['tag'] }] });
    expect(JSON.stringify(retagged.body)).not.toContain('lateMeal');
    expect((await put(row.documentId, { localDate: date, tag: 'sore' })).status).toBe(200);
    const stored = await q(UID).findOne({ where: { documentId: row.documentId } });
    expect(stored).toMatchObject({ localDate: date, tag: 'sore' });
  });
});

describe('the two areas (§4)', () => {
  afterEach(() => dayTagWrites(DAY_TAG_WRITES_LIVE));

  it('condition 5 is met: writes are on in the shipped code, so day_tags offers write', () => {
    expect(DAY_TAG_WRITES_LIVE).toBe(true);
    expect(areaTableOn('main').find((r) => r.id === 'day_tags')).toMatchObject({ highest: 'write', writeLine: expect.any(String) });
    expect(effectiveAreas({ day_tags: 'write' }, false).day_tags).toBe('write');
  });

  it('both are health areas; sensitive_tags is read only; neither is legacy', () => {
    expect(AREA_TABLE.find((r) => r.id === 'day_tags')).toMatchObject({ health: true, label: 'Day tags' });
    expect(AREA_TABLE.find((r) => r.id === 'sensitive_tags')).toMatchObject({ health: true, writeLine: null });
    expect(HEALTH_AREAS).toEqual(expect.arrayContaining(['day_tags', 'sensitive_tags']));
    expect(NOT_IN_LEGACY).toEqual(expect.arrayContaining(['day_tags', 'sensitive_tags']));
    const legacy = legacyAreas(true);
    expect(legacy.day_tags).toBeUndefined();
    expect(legacy.sensitive_tags).toBeUndefined();
    expect(effectiveAreas({ sensitive_tags: 'write' }, false).sensitive_tags).toBe('read');
    expect(effectiveAreas({ day_tags: 'write' }, false, 'gym').day_tags).toBeUndefined();
  });

  it('a new connection has neither; presets never raise either; sensitive_tags never takes write', () => {
    dayTagWrites(true);
    expect(startingLevels()).toMatchObject({ day_tags: 'none', sensitive_tags: 'none' });
    for (const preset of ['read_only', 'read_write_all'] as const) {
      const plan = planAreaChange({ current: {}, requested: {}, preset, gymLineShown: true });
      expect(plan.ok && [plan.next.day_tags, plan.next.sensitive_tags]).toEqual(['none', 'none']);
    }
    expect(planAreaChange({ current: {}, requested: { sensitive_tags: 'write' } })).toEqual({ ok: false, code: 'invalid_areas' });
    for (const [area, level] of [['sensitive_tags', 'read'], ['day_tags', 'write']] as const) {
      const own = planAreaChange({ current: {}, requested: { [area]: level } });
      expect(own.ok && own.next[area]).toBe(level);
    }
  });

  it('condition 5: with the switch off, day_tags tops out at read everywhere', () => {
    dayTagWrites(false);
    expect(planAreaChange({ current: {}, requested: { day_tags: 'write' } })).toEqual({ ok: false, code: 'invalid_areas' });
    expect(effectiveAreas({ day_tags: 'write' }, false).day_tags).toBe('read');
    expect(areaTableOn('main').find((r) => r.id === 'day_tags')).toMatchObject({ highest: 'read', writeLine: null });
    dayTagWrites(true);
    expect(areaTableOn('main').find((r) => r.id === 'day_tags')).toMatchObject({ highest: 'write', writeLine: expect.any(String) });
  });
});

describe('the connector', () => {
  let u: McpUser;
  const date = () => today();
  afterEach(() => dayTagWrites(true));
  afterAll(() => dayTagWrites(DAY_TAG_WRITES_LIVE));
  beforeAll(async () => {
    // Condition 5: on in the shipped code; a test that needs it off switches it (both module copies)
    expect(DAY_TAG_WRITES_LIVE).toBe(true);
    dayTagWrites(true);
    u = await seedUser('Tag Uma');
    for (const tag of ['travel', 'newMedicine', 'alcohol', 'shortNight']) await q(UID).create({ data: { owner: u.id, clientId: randomUUID(), localDate: date(), tag } });
    // A tombstone never shows
    await q(UID).create({ data: { owner: u.id, clientId: randomUUID(), localDate: date(), tag: 'sore', deletedAt: new Date() } });
    // Another user's tag never shows
    const other = await seedUser('Tag Otto');
    await q(UID).create({ data: { owner: other.id, clientId: randomUUID(), localDate: date(), tag: 'creatine' } });
  });

  it.each([
    ['day_tags only', { day_tags: 'read' }, ['travel', 'shortNight']],
    ['sensitive_tags only', { sensitive_tags: 'read' }, ['newMedicine', 'alcohol']],
    ['both', { day_tags: 'read', sensitive_tags: 'read' }, ['travel', 'newMedicine', 'alcohol', 'shortNight']],
  ])('%s: get_day_tags and get_today answer exactly the keys that grant reads, with no trace of the rest', async (_n, areas, expected) => {
    const { raw } = await issueGrant(u, { targets: 'read', ...areas });
    const tags = okOf(await callTool(raw, 'get_day_tags', { from: shift(date(), -1), to: date() }));
    expect(tags).toEqual({ days: [{ date: date(), tags: expected }] });
    const todayAnswer = okOf(await callTool(raw, 'get_today', {}));
    expect(todayAnswer.dayTags).toEqual(expected);
    const text = JSON.stringify([tags, todayAnswer]);
    for (const hidden of ['travel', 'newMedicine', 'alcohol', 'shortNight', 'sore', 'creatine'].filter((t) => !expected.includes(t))) expect(text).not.toContain(hidden);
  });

  it('neither area: get_day_tags is area_off naming day_tags, and get_today leaves dayTags out', async () => {
    const { raw } = await issueGrant(u, { targets: 'read' });
    const off = (await callTool(raw, 'get_day_tags', { from: date(), to: date() })).result;
    expect(off.structuredContent).toEqual({ say: offRead('day_tags'), status: 'area_off', area: 'day_tags' });
    expect(okOf(await callTool(raw, 'get_today', {}))).not.toHaveProperty('dayTags');
  });

  const COMBOS = (['none', 'read', 'write'] as const).flatMap((d) => (['none', 'read'] as const).map((s) => ({ day_tags: d, sensitive_tags: s })));
  it.each(['newMedicine', 'alcohol', 'period', 'Travel'])('condition 2: under every grant combination, Claude never adds, removes or changes %s', async (tag) => {
    const snapshot = async () => JSON.stringify(await q(UID).findMany({ where: { owner: { id: u.id } }, select: ['documentId', 'tag', 'localDate', 'deletedAt', 'lastEditedBy', 'updatedAt'], orderBy: { id: 'asc' } }));
    const before = await snapshot();
    for (const areas of COMBOS) {
      const { raw } = await issueGrant(u, areas);
      for (const answer of [await callTool(raw, 'tag_day', { clientId: randomUUID(), tag }), await callTool(raw, 'untag_day', { tag, localDate: date() })]) {
        expect(answer.error ?? answer.result?.isError).toBeTruthy();
      }
    }
    expect(await snapshot()).toBe(before);
    expect(await q(CHANGE).count({ where: { owner: { id: u.id } } })).toBe(0);
  });

  it('condition 5: with writes off, both writes are area_off even on a stored write grant', async () => {
    dayTagWrites(false);
    const { raw } = await issueGrant(u, { day_tags: 'write' });
    expect(errorOf(await callTool(raw, 'tag_day', { clientId: randomUUID(), tag: 'sore' }))).toBe(offWrite('day_tags'));
    expect(errorOf(await callTool(raw, 'untag_day', { tag: 'travel', localDate: date() }))).toBe(offWrite('day_tags'));
    expect(await q(UID).count({ where: { owner: { id: u.id }, tag: 'travel', deletedAt: null } })).toBe(1);
  });

  it('condition 3: tag writes count toward the daily write limit', async () => {
    const w = await seedUser('Tag Capa');
    const { raw } = await issueGrant(w, { day_tags: 'write' });
    const caps = getStrapi().config.get('plugin::end-users-mcp.writeCaps');
    getStrapi().config.set('plugin::end-users-mcp.writeCaps', { perGrantPerDay: 2, perUserPerDay: 100 });
    try {
      okOf(await callTool(raw, 'tag_day', { clientId: randomUUID(), tag: 'sore' }));
      okOf(await callTool(raw, 'untag_day', { tag: 'sore', localDate: today() }));
      expect(errorOf(await callTool(raw, 'tag_day', { clientId: randomUUID(), tag: 'travel' }))).toMatch(/daily limit/);
    } finally {
      getStrapi().config.set('plugin::end-users-mcp.writeCaps', caps);
    }
    expect(await q(UID).count({ where: { owner: { id: w.id }, deletedAt: null } })).toBe(0);
  });

  it('day_tags at read: both writes are area_off and write nothing', async () => {
    const { raw } = await issueGrant(u, { day_tags: 'read' });
    expect(errorOf(await callTool(raw, 'tag_day', { clientId: randomUUID(), tag: 'sore' }))).toBe(offWrite('day_tags'));
    expect(errorOf(await callTool(raw, 'untag_day', { tag: 'travel', localDate: date() }))).toBe(offWrite('day_tags'));
    expect(await q(UID).count({ where: { owner: { id: u.id }, tag: 'travel', deletedAt: null } })).toBe(1);
  });

  it('tag_day: created and marked, then existing for the same date (no second row); a future or old date writes nothing', async () => {
    const w = await seedUser('Tag Walt');
    const { raw, grantId } = await issueGrant(w, { day_tags: 'write' });
    const clientId = randomUUID();
    const made = okOf(await callTool(raw, 'tag_day', { clientId, tag: 'creatine' }));
    expect(made).toMatchObject({ date: today(), tag: 'creatine', status: 'created' });
    const row = await q(UID).findOne({ where: { documentId: made.documentId } });
    expect(row).toMatchObject({ clientId, localDate: today(), tag: 'creatine', addedBy: 'mcp', byClient: 'claude.ai' });
    expect(await q(CHANGE).findOne({ where: { entryDocumentId: made.documentId } })).toMatchObject({ grantId, tool: 'tag_day', type: 'day_tag', snapshot: null });
    // The same clientId: the first answer; a new clientId on the same date and tag: the live row, no second
    expect(okOf(await callTool(raw, 'tag_day', { clientId, tag: 'creatine' }))).toMatchObject({ documentId: made.documentId, status: 'existing' });
    expect(okOf(await callTool(raw, 'tag_day', { clientId: randomUUID(), tag: 'creatine' }))).toMatchObject({ documentId: made.documentId, status: 'existing' });
    expect(await q(UID).count({ where: { owner: { id: w.id } } })).toBe(1);
    expect(await q(CHANGE).count({ where: { owner: { id: w.id } } })).toBe(1);
    expect(errorOf(await callTool(raw, 'tag_day', { clientId: randomUUID(), tag: 'travel', localDate: shift(today(), 1) }))).toMatch(/future/);
    expect(errorOf(await callTool(raw, 'tag_day', { clientId: randomUUID(), tag: 'travel', localDate: shift(today(), -31) }))).toMatch(/30 days/);
    expect(await q(UID).count({ where: { owner: { id: w.id } } })).toBe(1);
  });

  it("untag_day: a tombstone marked as Claude's; absent when there's none; both undo from the app", async () => {
    const w = await seedUser('Tag Vera');
    const { raw, grantId } = await issueGrant(w, { day_tags: 'write' });
    const yesterday = shift(today(), -1);
    const own = await q(UID).create({ data: { owner: w.id, clientId: randomUUID(), localDate: yesterday, tag: 'lateMeal' } });
    const removed = okOf(await callTool(raw, 'untag_day', { tag: 'lateMeal', localDate: yesterday }));
    expect(removed).toEqual({ date: yesterday, tag: 'lateMeal', status: 'removed' });
    expect(await q(UID).findOne({ where: { id: own.id } })).toMatchObject({ deletedAt: expect.anything(), lastEditedBy: 'mcp' });
    expect(okOf(await callTool(raw, 'untag_day', { tag: 'lateMeal', localDate: yesterday }))).toEqual({ date: yesterday, tag: 'lateMeal', status: 'absent' });
    // Condition 4: the change snapshot holds the tombstone and markers only, and audit rows ids only
    const change = await q(CHANGE).findOne({ where: { grantId, tool: 'untag_day' } });
    expect(Object.keys(change.snapshot).sort()).toEqual(['byClient', 'deletedAt', 'lastEditedBy']);
    expect(JSON.stringify(await q('plugin::end-users-mcp.mcp-audit').findMany({ where: { grantId } }))).not.toContain('lateMeal');

    // Listed only with include=day_tags (older apps parse only the entry types)
    const plain = await request().get('/api/me/claude-changes').set(as(w.token));
    expect(plain.body.changes.filter((c: { type: string }) => c.type === 'day_tag')).toEqual([]);
    const listed = await request().get('/api/me/claude-changes?include=day_tags').set(as(w.token));
    const item = listed.body.changes.find((c: { tool: string }) => c.tool === 'untag_day');
    expect(item).toMatchObject({ type: 'day_tag', documentId: own.documentId, undoable: true });
    expect(JSON.stringify(listed.body)).not.toContain('lateMeal');

    // Undoing the untag brings the row back as it was
    expect((await request().post(`/api/me/claude-changes/${item.id}/undo`).set(as(w.token)).send({})).status).toBe(200);
    expect(await q(UID).findOne({ where: { id: own.id } })).toMatchObject({ deletedAt: null, lastEditedBy: null });

    // Undoing a tag_day tombstones it
    const made = okOf(await callTool(raw, 'tag_day', { clientId: randomUUID(), tag: 'shortNight' }));
    const tagItem = (await request().get('/api/me/claude-changes?include=day_tags').set(as(w.token))).body.changes.find((c: { tool: string }) => c.tool === 'tag_day');
    expect((await request().post(`/api/me/claude-changes/${tagItem.id}/undo`).set(as(w.token)).send({})).status).toBe(200);
    expect(await q(UID).findOne({ where: { documentId: made.documentId } })).toMatchObject({ deletedAt: expect.anything() });
  });

  it('undoing an untag after the user re-tagged that day is refused (409 already_exists), and nothing changes (§4)', async () => {
    const w = await seedUser('Tag Remy');
    const { raw } = await issueGrant(w, { day_tags: 'write' });
    const own = await q(UID).create({ data: { owner: w.id, clientId: randomUUID(), localDate: today(), tag: 'sore' } });
    okOf(await callTool(raw, 'untag_day', { tag: 'sore', localDate: today() }));
    // The app tags the day again: a new live row for the same pair
    const again = await request().post(PATH).set(as(w.token)).send({ data: { clientId: randomUUID(), localDate: today(), tag: 'sore' } });
    expect(again.status).toBe(201);
    const item = (await request().get('/api/me/claude-changes?include=day_tags').set(as(w.token))).body.changes.find((c: { tool: string }) => c.tool === 'untag_day');
    const undo = await request().post(`/api/me/claude-changes/${item.id}/undo`).set(as(w.token)).send({});
    expect(undo.status).toBe(409);
    expect(await q(UID).findOne({ where: { id: own.id } })).toMatchObject({ deletedAt: expect.anything() });
    expect(await q(UID).count({ where: { owner: { id: w.id }, tag: 'sore', deletedAt: null } })).toBe(1);
    expect(await q(CHANGE).findOne({ where: { id: item.id } })).toMatchObject({ undoneAt: null });
  });

  it("the writer checks the key itself, not only the tools' enum: a sensitive key or period never writes", async () => {
    const w = await seedUser('Tag Wren');
    await q(UID).create({ data: { owner: w.id, clientId: randomUUID(), localDate: today(), tag: 'alcohol' } });
    const grant = { userId: w.id, userDocumentId: w.documentId, grantId: 1, clientId: 'test-client', clientHost: 'claude.ai', scope: [], includeHealthConnect: false, areas: { day_tags: 'write', sensitive_tags: 'read' } } as AccessGrant;
    const factory = ownedWriters(getStrapi());
    for (const tag of ['newMedicine', 'alcohol', 'period', 'Travel']) {
      await expect(factory(grant, 'tag_day').tagDay!({ clientId: randomUUID(), tag: tag as never })).rejects.toThrow(/tag must be one of/);
      await expect(factory(grant, 'untag_day').untagDay!({ localDate: today(), tag: tag as never })).rejects.toThrow(/tag must be one of/);
    }
    expect(await q(UID).count({ where: { owner: { id: w.id } } })).toBe(1);
    expect(await q(UID).count({ where: { owner: { id: w.id }, tag: 'alcohol', deletedAt: null } })).toBe(1);
    expect(await q(CHANGE).count({ where: { owner: { id: w.id } } })).toBe(0);
  });

  // #1132 (QA 3's mutants on #941)
  it('R3: a read by id keeps the sensitive-tag filter (no tool reads day tags by id today; the filter stays for one that will)', async () => {
    const w = await seedUser('Tag Byid');
    const row = await q(UID).create({ data: { owner: w.id, clientId: randomUUID(), localDate: today(), tag: 'alcohol' } });
    const reader = (sensitive: string) => ownedReaders(getStrapi())({ userId: w.id, userDocumentId: w.documentId, includeHealthConnect: false, areas: { day_tags: 'read', sensitive_tags: sensitive } });
    expect(await reader('none').get(UID, row.documentId, ['tag'])).toBeNull();
    expect(await reader('read').get(UID, row.documentId, ['tag'])).toMatchObject({ tag: 'alcohol' });
  });

  it('W4: tagDay checks day_tags itself, not only the registry: at none it refuses and writes nothing', async () => {
    const w = await seedUser('Tag Nowrite');
    const grant = { userId: w.id, userDocumentId: w.documentId, grantId: 1, clientId: 'test-client', clientHost: 'claude.ai', scope: [], includeHealthConnect: false, areas: { day_tags: 'none' } } as AccessGrant;
    await expect(ownedWriters(getStrapi())(grant, 'tag_day').tagDay!({ clientId: randomUUID(), tag: NEUTRAL_DAY_TAGS[0] as never })).rejects.toThrow(/Not allowed/);
    expect(await q(UID).count({ where: { owner: { id: w.id } } })).toBe(0);
  });

  it('the tools: annotations as the contract says', async () => {
    const { raw } = await issueGrant(u, { day_tags: 'write' });
    const tools = (await listTools(raw)).filter((t) => ['get_day_tags', 'tag_day', 'untag_day'].includes(t.name));
    const by = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    expect(by.get_day_tags).toMatchObject({ readOnlyHint: true });
    expect(by.tag_day).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(by.untag_day).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
  });
});
