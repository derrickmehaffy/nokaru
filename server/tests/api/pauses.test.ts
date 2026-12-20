/**
 * Planned pauses on the server (docs/contracts/pauses.md §1, §4, §6, #981): the synced type and its
 * rules (the length, how far back and ahead, overlap, the caps, an update's newly paused days, an
 * undelete), owner scoping, the connector's `paused`, and the export. Dates are relative to today, in
 * each test user's time zone. Synthetic users.
 */
import { randomUUID } from 'node:crypto';

import { readZip } from '../../src/lib/export/zip';
import { localDateOf } from '../../src/shared/dates';
import { pauseAddDays } from '../../src/shared/pauses';
import { WRITE_ALL, callTool, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const PATH = '/api/pauses';
const UID = 'api::pause.pause';

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
});
afterAll(async () => {
  await teardownStrapi();
});

const todayOf = (u: McpUser) => localDateOf(new Date(), u.tz);
const day = (u: McpUser, n: number) => pauseAddDays(todayOf(u), n);
const create = (u: McpUser, fromDate: string, toDate: string, extra: Record<string, unknown> = {}) => request().post(PATH).set(as(u.token)).send({ data: { clientId: randomUUID(), fromDate, toDate, ...extra } });
const put = (u: McpUser, id: string, data: Record<string, unknown>) => request().put(`${PATH}/${id}`).set(as(u.token)).send({ data });
const codeOf = (res: { body: { error?: { details?: { code?: string } } } }) => res.body.error?.details?.code;

describe('the type (§1)', () => {
  it('a pause is stored and pulled; 28 days allowed, 29 refused at toDate; a reason key refused', async () => {
    const u = await seedUser('Pat Pause');
    const ok = await create(u, day(u, 0), day(u, 27));
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ fromDate: day(u, 0), toDate: day(u, 27) });
    const long = await create(u, day(u, 40), day(u, 68));
    expect([long.status, codeOf(long)]).toEqual([400, 'pause_too_long']);
    expect((await create(u, day(u, 80), day(u, 81), { reason: 'travel' })).status).toBe(400);
    expect((await create(u, day(u, 90), day(u, 89))).status).toBe(400);
    const pulled = await request().get(PATH).set(as(u.token));
    expect(pulled.body.data.map((p: { fromDate: string }) => p.fromDate)).toEqual([day(u, 0)]);
  });

  it('14 days back allowed and 15 refused; 365 ahead allowed and 366 refused; in the profile’s zone, far from UTC', async () => {
    for (const tz of ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      const u = await seedUser(`Tz ${tz.slice(-6)}`, tz);
      expect([tz, (await create(u, day(u, -14), day(u, -13))).status]).toEqual([tz, 201]);
      const back = await create(u, day(u, -15), day(u, -15));
      expect([tz, back.status, codeOf(back)]).toEqual([tz, 400, 'pause_too_far_back']);
      expect([tz, (await create(u, day(u, 365), day(u, 365))).status]).toEqual([tz, 201]);
      const ahead = await create(u, day(u, 366), day(u, 366));
      expect([tz, ahead.status, codeOf(ahead)]).toEqual([tz, 400, 'pause_too_far_ahead']);
    }
  });

  it('an update: ending early or starting later is fine; stretching over days more than 14 back is refused, at either end', async () => {
    const u = await seedUser('Ute Update');
    const row = (await create(u, day(u, -14), day(u, -1))).body.data;
    // Three weeks later in effect: shift the stored dates back by hand, as time would
    await q(UID).update({ where: { documentId: row.documentId }, data: { fromDate: day(u, -30), toDate: day(u, -20) } });
    expect((await put(u, row.documentId, { toDate: day(u, -25) })).status).toBe(200);
    expect((await put(u, row.documentId, { fromDate: day(u, -28) })).status).toBe(200);
    const later = await put(u, row.documentId, { toDate: day(u, -16) });
    expect([later.status, codeOf(later)]).toEqual([400, 'pause_too_far_back']);
    const earlier = await put(u, row.documentId, { fromDate: day(u, -31) });
    expect([earlier.status, codeOf(earlier)]).toEqual([400, 'pause_too_far_back']);
    // Extending into the window is fine: only the newly paused days are checked
    const open = (await create(u, day(u, -10), day(u, -5))).body.data;
    expect((await put(u, open.documentId, { toDate: day(u, 2) })).status).toBe(200);
  });

  it('no overlap (touching days are fine); a tombstoned pause never blocks; an undelete is checked again', async () => {
    const u = await seedUser('Ola Overlap');
    const a = (await create(u, day(u, 1), day(u, 7))).body.data;
    const clash = await create(u, day(u, 7), day(u, 9));
    expect([clash.status, codeOf(clash)]).toEqual([409, 'pause_overlap']);
    expect((await create(u, day(u, 8), day(u, 9))).status).toBe(201);
    expect((await put(u, a.documentId, { deletedAt: new Date().toISOString() })).status).toBe(200);
    const over = (await create(u, day(u, 2), day(u, 5))).body.data;
    expect(over).toBeTruthy();
    const back = await put(u, a.documentId, { deletedAt: null });
    expect([back.status, codeOf(back)]).toEqual([409, 'pause_overlap']);
    // An undelete of an old pause rechecks the dates too
    const old = (await create(u, day(u, -3), day(u, -2))).body.data;
    await put(u, old.documentId, { deletedAt: new Date().toISOString() });
    await q(UID).update({ where: { documentId: old.documentId }, data: { fromDate: day(u, -40), toDate: day(u, -39) } });
    const revived = await put(u, old.documentId, { deletedAt: null });
    expect([revived.status, codeOf(revived)]).toEqual([400, 'pause_too_far_back']);
  });

  it('at most 5 open pauses (an undelete counts), and at most 200 live rows', async () => {
    const u = await seedUser('Fay Fivecap');
    for (let i = 0; i < 5; i++) expect((await create(u, day(u, 10 * i), day(u, 10 * i + 1))).status).toBe(201);
    const sixth = await create(u, day(u, 60), day(u, 61));
    expect([sixth.status, codeOf(sixth)]).toEqual([409, 'too_many_pauses']);
    // A past pause isn't open, so it's fine
    expect((await create(u, day(u, -5), day(u, -4))).status).toBe(201);
    const h = await seedUser('Hal Historyfull');
    const userId = h.id;
    const rows = Array.from({ length: 200 }, (_, i) => ({ owner: userId, clientId: randomUUID(), fromDate: pauseAddDays('2020-01-01', 2 * i), toDate: pauseAddDays('2020-01-01', 2 * i) }));
    for (const data of rows) await q(UID).create({ data });
    const full = await create(h, day(h, 1), day(h, 1));
    expect([full.status, codeOf(full)]).toEqual([409, 'pause_history_full']);
  });

  it('owner scoping: another user’s pause is never read, changed or counted', async () => {
    const a = await seedUser('Ann Ownerpause');
    const b = await seedUser('Bea Otherpause');
    const mine = (await create(a, day(a, 1), day(a, 3))).body.data;
    expect((await put(b, mine.documentId, { toDate: day(a, 2) })).status).toBe(404);
    expect((await create(b, day(b, 1), day(b, 3))).status).toBe(201);
    expect((await request().get(PATH).set(as(b.token))).body.data.map((p: { documentId: string }) => p.documentId)).not.toContain(mine.documentId);
  });
});

describe('the connector (§4)', () => {
  it('paused on get_days and get_today with days_off, from live pauses only; left out without the area', async () => {
    const u = await seedUser('Cy Connectorpause');
    await create(u, day(u, -1), day(u, 0));
    const gone = (await create(u, day(u, -4), day(u, -3))).body.data;
    await put(u, gone.documentId, { deletedAt: new Date().toISOString() });
    const raw = (await issueGrant(u, { ...WRITE_ALL, days_off: 'read' })).raw;
    const days = okOf(await callTool(raw, 'get_days', { from: day(u, -4), to: day(u, 0) })).days as Array<{ date: string; paused?: true }>;
    expect(days.map((d) => d.paused ?? null)).toEqual([null, null, null, true, true]);
    expect(okOf(await callTool(raw, 'get_today', {})).paused).toBe(true);
    const none = (await issueGrant(u, { ...WRITE_ALL, days_off: 'none' })).raw;
    expect((okOf(await callTool(none, 'get_days', { from: day(u, -4), to: day(u, 0) })).days as Array<Record<string, unknown>>).some((d) => 'paused' in d)).toBe(false);
    expect(okOf(await callTool(none, 'get_today', {}))).not.toHaveProperty('paused');
  });
});

describe('app-config and the export (§1, §5)', () => {
  const binary = (res: { on(e: string, cb: (c?: Buffer) => void): void }, cb: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (c) => chunks.push(c as Buffer));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  };
  it('app-config says pauses; the export carries json/pauses.json with live rows only, dates and times', async () => {
    expect((await request().get('/api/app-config')).body.pauses).toBe(true);
    const u = await seedUser('Eve Exportpause');
    await create(u, day(u, 1), day(u, 2));
    const gone = (await create(u, day(u, 5), day(u, 6))).body.data;
    await put(u, gone.documentId, { deletedAt: new Date().toISOString() });
    const res = await request().post('/api/me/export').set(as(u.token)).buffer(true).parse(binary as never);
    expect(res.status).toBe(200);
    const files = readZip(res.body as Buffer);
    const rows = JSON.parse(files.get('json/pauses.json')!.toString('utf8')) as Array<Record<string, unknown>>;
    expect(rows.map((r) => [r.fromDate, r.toDate])).toEqual([[day(u, 1), day(u, 2)]]);
    // The fields every per-user type exports (export/build.ts fieldsOf): no owner, no internal id, no deletedAt;
    // and the Claude marks (mcp-plan-break.md §4), as every marked type exports them
    expect(Object.keys(rows[0]).sort()).toEqual(['addedBy', 'byClient', 'clientId', 'createdAt', 'documentId', 'fromDate', 'lastEditedBy', 'publishedAt', 'toDate', 'updatedAt']);
  });
});
