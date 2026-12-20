/**
 * Planned breaks through Claude (docs/contracts/mcp-plan-break.md §6, #981): the switch, list_breaks,
 * plan_break's three actions with the confirm and the no-lived-days rule, the marks, the change rows
 * with Undo, and owner scoping. Dates relative to today in each user's zone. Synthetic users.
 */
import { randomUUID } from 'node:crypto';

import { BREAK_WRITES_LIVE } from '../../src/lib/mcp-areas';
import { localDateOf } from '../../src/shared/dates';
import { pauseAddDays } from '../../src/shared/pauses';
import { breakWrites } from '../helpers/break-writes';
import { WRITE_ALL, callTool, issueGrant, listTools, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const PAUSE = 'api::pause.pause';
const CHANGE = 'api::mcp-change.mcp-change';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
});
afterAll(async () => {
  breakWrites(BREAK_WRITES_LIVE);
  await teardownStrapi();
});
beforeEach(() => breakWrites(true));

const day = (u: McpUser, n: number) => pauseAddDays(localDateOf(new Date(), u.tz), n);
const grantOf = async (u: McpUser, level = 'write') => (await issueGrant(u, { ...WRITE_ALL, days_off: level })).raw;
const plan = (raw: string, args: Record<string, unknown>) => callTool(raw, 'plan_break', { clientId: randomUUID(), ...args });
const list = async (raw: string, args: Record<string, unknown> = {}) => okOf(await callTool(raw, 'list_breaks', args)).breaks as Array<{ id: string; fromDate: string; toDate: string; open: boolean; byClaude: boolean }>;
const names = async (raw: string) => (await listTools(raw)).map((t) => t.name);
const appPause = (u: McpUser, fromDate: string, toDate: string) => request().post('/api/pauses').set(as(u.token)).send({ data: { clientId: randomUUID(), fromDate, toDate } });
const stored = (id: string) => q(PAUSE).findOne({ where: { documentId: id } }) as Promise<Record<string, unknown>>;
const changesOf = (u: McpUser) => q(CHANGE).findMany({ where: { owner: { id: u.id }, type: 'pause' }, orderBy: { id: 'asc' } }) as Promise<Array<{ id: number; snapshot: unknown }>>;
const undo = (u: McpUser, id: number) => request().post(`/api/me/claude-changes/${id}/undo`).set(as(u.token));
const text = (a: { result?: { content?: Array<{ text: string }> } }) => a.result?.content?.[0]?.text ?? '';

describe('the switch and the area (§1)', () => {
  it('ships on; switched off, plan_break is unlisted, list_breaks works, app-config has no breakWrites', async () => {
    expect(BREAK_WRITES_LIVE).toBe(true);
    breakWrites(false);
    const u = await seedUser('Sid Switchoff');
    const raw = await grantOf(u);
    expect(await names(raw)).not.toContain('plan_break');
    expect(await names(raw)).toContain('list_breaks');
    expect((await request().get('/api/app-config')).body).not.toHaveProperty('breakWrites');
  });

  it('on: listed at days_off write, app-config says breakWrites; read refuses every action', async () => {
    const u = await seedUser('Ona Switchon');
    expect((await request().get('/api/app-config')).body.breakWrites).toBe(true);
    expect(await names(await grantOf(u))).toContain('plan_break');
    const read = await grantOf(u, 'read');
    for (const action of ['add', 'end', 'cancel']) {
      const out = await plan(read, { action, id: 'x', fromDate: day(u, 1), toDate: day(u, 2) });
      expect([action, out.result?.structuredContent?.status]).toEqual([action, 'area_off']);
    }
    expect(await q(PAUSE).count({ where: { owner: { id: u.id } } })).toBe(0);
  });
});

describe('list_breaks (§2)', () => {
  it('live pauses in the default range, with open and byClaude', async () => {
    const u = await seedUser('Lia Listbreaks');
    const raw = await grantOf(u);
    await appPause(u, day(u, -10), day(u, -8));
    okOf(await plan(raw, { action: 'add', fromDate: day(u, 5), toDate: day(u, 6) }));
    const gone = (await appPause(u, day(u, 20), day(u, 21))).body.data;
    await request().put(`/api/pauses/${gone.documentId}`).set(as(u.token)).send({ data: { deletedAt: new Date().toISOString() } });
    const breaks = await list(raw);
    expect(breaks.map((b) => [b.fromDate, b.open, b.byClaude])).toEqual([
      [day(u, -10), false, false],
      [day(u, 5), true, true],
    ]);
  });
});

describe('plan_break (§3)', () => {
  it('add: saved with the marks, a pause rule’s refusal names its code, and a retry never changes the pause', async () => {
    const u = await seedUser('Ada Addbreak');
    const raw = await grantOf(u);
    const clientId = randomUUID();
    const made = okOf(await callTool(raw, 'plan_break', { clientId, action: 'add', fromDate: day(u, 2), toDate: day(u, 4) }));
    expect(made).toMatchObject({ status: 'saved', action: 'add', fromDate: day(u, 2), toDate: day(u, 4) });
    expect(await stored(made.id)).toMatchObject({ addedBy: 'mcp', lastEditedBy: 'mcp' });
    const again = okOf(await callTool(raw, 'plan_break', { clientId, action: 'add', fromDate: day(u, 7), toDate: day(u, 9) }));
    expect(again).toMatchObject({ status: 'existing', id: made.id, fromDate: day(u, 2), toDate: day(u, 4) });
    for (const [args, code] of [
      [{ fromDate: day(u, 3), toDate: day(u, 5) }, 'pause_overlap'],
      [{ fromDate: day(u, 30), toDate: day(u, 60) }, 'pause_too_long'],
      [{ fromDate: day(u, -20), toDate: day(u, -19) }, 'pause_too_far_back'],
    ] as const) {
      const out = await plan(raw, { action: 'add', ...args });
      expect([code, out.result?.isError]).toEqual([code, true]);
      expect(text(out)).toContain(`(${code})`);
    }
    expect(await q(PAUSE).count({ where: { owner: { id: u.id } } })).toBe(1);
  });

  it('end: only shortens, never before today; cancel: only before a break starts', async () => {
    const u = await seedUser('Eli Endcancel');
    const raw = await grantOf(u);
    const running = okOf(await plan(raw, { action: 'add', fromDate: day(u, -3), toDate: day(u, 5) })).id;
    for (const onDate of [day(u, -1), day(u, 5), day(u, 9)]) expect((await plan(raw, { action: 'end', id: running, onDate })).result?.isError).toBe(true);
    const cancelRunning = await plan(raw, { action: 'cancel', id: running });
    expect(text(cancelRunning)).toMatch(/started: end it today/);
    expect(okOf(await plan(raw, { action: 'end', id: running }))).toMatchObject({ status: 'saved', toDate: day(u, 0) });
    const future = okOf(await plan(raw, { action: 'add', fromDate: day(u, 10), toDate: day(u, 12) })).id;
    expect(okOf(await plan(raw, { action: 'cancel', id: future })).status).toBe('saved');
    expect((await stored(future)).deletedAt).toBeTruthy();
  });

  it('the confirm: needed on a user-set, a user-edited and a user-set-then-Claude-ended break; not on Claude’s own', async () => {
    const u = await seedUser('Cleo Confirm');
    const raw = await grantOf(u);
    const userSet = (await appPause(u, day(u, 10), day(u, 14))).body.data.documentId as string;
    const ask = okOf(await plan(raw, { action: 'end', id: userSet, onDate: day(u, 12) }));
    expect(ask).toMatchObject({ status: 'needs_confirmation' });
    expect((await stored(userSet)).toDate).toBe(day(u, 14));
    expect(okOf(await plan(raw, { action: 'end', id: userSet, onDate: day(u, 12), confirmToken: ask.confirmToken })).status).toBe('saved');
    // Claude ended it, but it's still the user's: a second end asks again (addedBy isn't mcp)
    expect(okOf(await plan(raw, { action: 'end', id: userSet, onDate: day(u, 11) })).status).toBe('needs_confirmation');
    const mine = okOf(await plan(raw, { action: 'add', fromDate: day(u, 20), toDate: day(u, 24) })).id;
    expect(okOf(await plan(raw, { action: 'end', id: mine, onDate: day(u, 22) })).status).toBe('saved');
    // The app edits Claude's break: now the user's, so a cancel asks
    await request().put(`/api/pauses/${mine}`).set(as(u.token)).send({ data: { toDate: day(u, 21) } });
    expect((await stored(mine)).lastEditedBy ?? null).toBeNull();
    expect(okOf(await plan(raw, { action: 'cancel', id: mine })).status).toBe('needs_confirmation');
  });

  it('no token, the app edits Claude’s break in between: the end is refused, nothing changes (Security on #1108)', async () => {
    const u = await seedUser('Rae Racebreak');
    const raw = await grantOf(u);
    const id = okOf(await plan(raw, { action: 'add', fromDate: day(u, 10), toDate: day(u, 14) })).id;
    // Simulates the app's edit landing between plan_break's first read and its lock: the stored row
    // changes after the writer read it. Done here by editing first; the in-lock check sees the change
    // whichever way round, and the user-edited break needs the yes.
    await request().put(`/api/pauses/${id}`).set(as(u.token)).send({ data: { toDate: day(u, 13) } });
    const out = okOf(await plan(raw, { action: 'end', id, onDate: day(u, 12) }));
    expect(out.status).toBe('needs_confirmation');
    expect((await stored(id)).toDate).toBe(day(u, 13));
  });

  it('a retry of a removed break says so and never brings it back (QA 3 on #1108)', async () => {
    const u = await seedUser('Ria Retrygone');
    const raw = await grantOf(u);
    const clientId = randomUUID();
    const id = okOf(await callTool(raw, 'plan_break', { clientId, action: 'add', fromDate: day(u, 20), toDate: day(u, 21) })).id;
    okOf(await plan(raw, { action: 'cancel', id }));
    const again = okOf(await callTool(raw, 'plan_break', { clientId, action: 'add', fromDate: day(u, 20), toDate: day(u, 21) }));
    expect(again.status).toBe('existing');
    expect(again.say).toMatch(/removed/);
    expect((await stored(id)).deletedAt).toBeTruthy();
  });

  it('the token: refused for other arguments, once spent, after the pause changed, and with the level lowered', async () => {
    const u = await seedUser('Tom Tokenbreak');
    const raw = await grantOf(u);
    const id = (await appPause(u, day(u, 10), day(u, 14))).body.data.documentId as string;
    const a = okOf(await plan(raw, { action: 'end', id, onDate: day(u, 12) }));
    expect((await plan(raw, { action: 'end', id, onDate: day(u, 11), confirmToken: a.confirmToken })).result?.isError).toBe(true);
    expect((await plan(raw, { action: 'end', id, onDate: day(u, 12), confirmToken: a.confirmToken })).result?.isError).toBe(true);
    const b = okOf(await plan(raw, { action: 'end', id, onDate: day(u, 12) }));
    await request().put(`/api/pauses/${id}`).set(as(u.token)).send({ data: { toDate: day(u, 13) } });
    expect(text(await plan(raw, { action: 'end', id, onDate: day(u, 12), confirmToken: b.confirmToken }))).toMatch(/changed/i);
    const c = okOf(await plan(raw, { action: 'end', id, onDate: day(u, 12) }));
    const grant = await q('plugin::end-users-mcp.mcp-grant').findOne({ where: { user: { id: u.id } }, orderBy: { id: 'desc' } });
    await q('plugin::end-users-mcp.mcp-grant').update({ where: { id: grant.id }, data: { areas: { ...WRITE_ALL, days_off: 'read' } } });
    expect((await plan(raw, { action: 'end', id, onDate: day(u, 12), confirmToken: c.confirmToken })).result?.structuredContent?.status).toBe('area_off');
    expect((await stored(id)).toDate).toBe(day(u, 13));
  });

  it('owner scoping: another user’s pause is not found, never listed or changed', async () => {
    const a = await seedUser('Ann Ownerbreak');
    const b = await seedUser('Bo Otherbreak');
    const theirs = (await appPause(a, day(a, 5), day(a, 7))).body.data.documentId as string;
    const raw = await grantOf(b);
    for (const action of ['end', 'cancel']) expect(text(await plan(raw, { action, id: theirs }))).toMatch(/no break with that id/);
    expect((await list(raw)).map((x) => x.id)).not.toContain(theirs);
    expect((await stored(theirs)).toDate).toBe(day(a, 7));
  });
});

describe('changes and Undo (§4)', () => {
  it('one row per write, dates only, listed with include=pauses as pause: { action, dates }; the audit row holds no date', async () => {
    const u = await seedUser('Rio Rowsbreak');
    const raw = await grantOf(u);
    const id = okOf(await plan(raw, { action: 'add', fromDate: day(u, 3), toDate: day(u, 8) })).id;
    okOf(await plan(raw, { action: 'end', id, onDate: day(u, 5) }));
    const rows = await changesOf(u);
    expect(rows.map((r) => r.snapshot)).toEqual([null, { toDate: day(u, 8), lastEditedBy: 'mcp', byClient: 'claude.ai' }]);
    expect((await request().get('/api/me/claude-changes?include=gym').set(as(u.token))).body.changes.some((c: { type: string }) => c.type === 'pause')).toBe(false);
    const listed = (await request().get('/api/me/claude-changes?include=pauses').set(as(u.token))).body.changes as Array<Record<string, unknown>>;
    expect(listed.filter((c) => c.type === 'pause').map((c) => c.pause)).toEqual([
      { action: 'end', fromDate: day(u, 3), toDate: day(u, 5) },
      { action: 'add', fromDate: day(u, 3), toDate: day(u, 5) },
    ]);
    const audits = await q(AUDIT).findMany({ where: { tool: 'plan_break' } });
    expect(audits.map((a: { status: string }) => a.status)).toEqual(expect.arrayContaining(['add', 'end']));
    // No pause date (the audit rows' own createdAt times aside)
    for (const d of [day(u, 3), day(u, 5), day(u, 8)]) expect(JSON.stringify(audits.map((x: Record<string, unknown>) => ({ ...x, createdAt: null, updatedAt: null })))).not.toContain(d);
  });

  it('Undo: an end gets its toDate back; a cancel comes back; an add goes; refused once changed', async () => {
    const u = await seedUser('Uri Undobreak');
    const raw = await grantOf(u);
    const id = okOf(await plan(raw, { action: 'add', fromDate: day(u, 3), toDate: day(u, 8) })).id;
    okOf(await plan(raw, { action: 'end', id, onDate: day(u, 5) }));
    const [add, end] = await changesOf(u);
    expect((await undo(u, end.id)).status).toBe(200);
    expect((await stored(id)).toDate).toBe(day(u, 8));
    // §4 as written: the end's Undo changed the pause, so the add's Undo is now changed_since (QA 3 on #1108)
    const stale = await undo(u, add.id);
    expect([stale.status, stale.body.error?.details?.code]).toEqual([409, 'changed_since']);
    expect((await stored(id)).deletedAt ?? null).toBeNull();
    // An add's own Undo, on a pause nothing changed since, tombstones it
    const fresh = okOf(await plan(raw, { action: 'add', fromDate: day(u, 40), toDate: day(u, 41) })).id;
    expect((await undo(u, (await changesOf(u)).at(-1)!.id)).status).toBe(200);
    expect((await stored(fresh)).deletedAt).toBeTruthy();
    const f = okOf(await plan(raw, { action: 'add', fromDate: day(u, 20), toDate: day(u, 21) })).id;
    okOf(await plan(raw, { action: 'cancel', id: f }));
    const cancel = (await changesOf(u)).at(-1)!;
    expect((await undo(u, cancel.id)).status).toBe(200);
    expect((await stored(f)).deletedAt ?? null).toBeNull();
    const g = okOf(await plan(raw, { action: 'add', fromDate: day(u, 30), toDate: day(u, 31) })).id;
    await request().put(`/api/pauses/${g}`).set(as(u.token)).send({ data: { toDate: day(u, 32) } });
    const changed = await undo(u, (await changesOf(u)).at(-1)!.id);
    expect([changed.status, changed.body.error?.details?.code]).toEqual([409, 'changed_since']);
  });

  // A cancel's Undo past the 14 days (pause_too_far_back) needs a break 15+ days old: the undelete-as-create
  // rule it relies on is pinned in tests/api/pauses.test.ts (#1098), and the 409 mapping by the cases below
  it('Undo refused by the rules: an overlap, and the 5-open cap, each a 409 with the rule’s code', async () => {
    const u = await seedUser('Ola Undorules');
    const raw = await grantOf(u);
    const f = okOf(await plan(raw, { action: 'add', fromDate: day(u, 10), toDate: day(u, 12) })).id;
    okOf(await plan(raw, { action: 'cancel', id: f }));
    await appPause(u, day(u, 11), day(u, 11));
    const overlap = await undo(u, (await changesOf(u)).at(-1)!.id);
    expect([overlap.status, overlap.body.error?.details?.code]).toEqual([409, 'pause_overlap']);
    const v = await seedUser('Fay Undocap');
    const rawV = await grantOf(v);
    const past = okOf(await plan(rawV, { action: 'add', fromDate: day(v, -2), toDate: day(v, 3) })).id;
    okOf(await plan(rawV, { action: 'end', id: past }));
    // Ended today: still open. Five more open ones fill the cap only once it's closed; so close it by hand
    await q(PAUSE).update({ where: { documentId: past }, data: { toDate: day(v, -1) } });
    for (let i = 0; i < 5; i++) await appPause(v, day(v, 40 + 3 * i), day(v, 40 + 3 * i));
    const end = (await changesOf(v)).at(-1)!;
    await q(CHANGE).update({ where: { id: end.id }, data: { entryUpdatedAt: (await stored(past)).updatedAt } });
    const capped = await undo(v, end.id);
    expect([capped.status, capped.body.error?.details?.code]).toEqual([409, 'too_many_pauses']);
  });
});
