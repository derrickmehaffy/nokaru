/**
 * The export (docs/contracts/export.md): POST /api/me/export streams the signed-in user's zip. Every
 * owned type is placed; only the user's own live rows; the profile and food profile as the app reads
 * them; Claude's records without tokens or snapshots; CSV escaping; photos only when asked; the
 * limits, the credentials, and a mid-stream abort. Synthetic data.
 */
import { randomUUID } from 'node:crypto';

import { OWNED_UIDS } from '../../src/lib/account-data';
import { EXCLUDED, PLACED_ELSEWHERE, fieldsOf } from '../../src/lib/export/build';
import { readZip } from '../../src/lib/export/zip';
import { getFoodProfile, patchFoodProfile } from '../../src/lib/food-profile';
import { PER_USER_UIDS } from '../../src/lib/per-user';
import { PROFILE_READ_FIELDS } from '../../src/lib/profile';
import { issueGrant, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const UID = 'api::data-export.data-export';
const MEAL = 'api::meal-entry.meal-entry';
const WEIGHT = 'api::weight-entry.weight-entry';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

/** The binary body, whole. */
const binary = (res: { on(e: string, cb: (c?: Buffer) => void): void }, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c) => chunks.push(c as Buffer));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
const exportOf = (u: McpUser, query = '') => request().post(`/api/me/export${query}`).set(as(u.token)).buffer(true).parse(binary as never);
const json = (files: Map<string, Buffer>, name: string) => JSON.parse(files.get(name)!.toString('utf8'));
const meal = (u: McpUser, over: Record<string, unknown> = {}) =>
  q(MEAL).create({ data: { owner: u.id, clientId: randomUUID(), localDate: '2026-11-20', eatenAt: new Date('2026-11-20T12:00:00Z'), slot: 'lunch', description: 'Bean bowl', items: [{ name: 'Beans', portion: '1 cup', calories: 200, proteinG: 12 }], calories: 200, proteinG: 12, source: 'manual', ...over } });
const clearExports = (u: McpUser) => q(UID).deleteMany({ where: { owner: { id: u.id } } });

describe('coverage (export.md §5.1)', () => {
  it('every owned type is in the export or on the excluded list', () => {
    const excluded = Object.values(EXCLUDED).flatMap((e) => e.uids as readonly string[]);
    const placed = new Set<string>([...PER_USER_UIDS, ...Object.keys(PLACED_ELSEWHERE), ...excluded]);
    expect(OWNED_UIDS.filter((uid) => !placed.has(uid))).toEqual([]);
  });
});

describe('fields (export.md §2: the sync API’s shape)', () => {
  it('no Strapi-private attribute of any per-user type is exported', () => {
    for (const uid of PER_USER_UIDS) {
      const attributes = (getStrapi().contentType(uid as never) as unknown as { attributes: Record<string, { private?: boolean }> }).attributes;
      const privates = Object.entries(attributes).filter(([, a]) => a.private === true).map(([k]) => k);
      expect([uid, fieldsOf(getStrapi(), uid).filter((f) => privates.includes(f))]).toEqual([uid, []]);
    }
    expect(fieldsOf(getStrapi(), MEAL)).not.toContain('removedItems');
    expect(fieldsOf(getStrapi(), MEAL)).not.toContain('fromLeftoverId');
    expect(fieldsOf(getStrapi(), 'api::user-recipe.user-recipe')).not.toContain('estimateKey');
  });
});

describe('POST /api/me/export', () => {
  let u: McpUser;
  let files: Map<string, Buffer>;
  let headers: Record<string, string>;
  beforeAll(async () => {
    u = await seedUser('Export Eve');
    await meal(u, { description: '=HYPERLINK("http://x")' });
    await meal(u, { description: 'gone', deletedAt: new Date() });
    await q(WEIGHT).create({ data: { owner: u.id, clientId: randomUUID(), localDate: '2026-11-20', measuredAt: new Date('2026-11-20T07:00:00Z'), weightKg: 70.4, source: 'manual' } });
    await patchFoodProfile(getStrapi(), u.id, { finished: true });
    await issueGrant(u, { meals: 'read' });
    const other = await seedUser('Export Otto');
    await meal(other, { description: 'Not Eve’s' });
    const res = await exportOf(u);
    expect(res.status).toBe(200);
    headers = res.headers as Record<string, string>;
    files = readZip(res.body as Buffer);
  });

  it('a zip, with no-store, an attachment name, and the manifest and README', () => {
    expect(headers['content-type']).toMatch(/application\/zip/);
    expect(headers['cache-control']).toBe('private, no-store');
    expect(headers['content-disposition']).toMatch(/^attachment; filename="nokaru-export-\d{4}-\d{2}-\d{2}\.zip"$/);
    const manifest = json(files, 'manifest.json');
    expect(manifest.exportVersion).toBe(1);
    expect(Object.keys(manifest.excluded).sort()).toEqual(['live_gym', 'meal_photos', 'not_yours', 'phone_only', 'service_records']);
    expect(files.get('README.txt')!.toString()).toMatch(/health data/);
  });

  it('one file per per-user type; only the user’s own live rows, with no owner or internal id', () => {
    for (const uid of PER_USER_UIDS) {
      const plural = (getStrapi().contentType(uid as never) as unknown as { info: { pluralName: string } }).info.pluralName;
      expect(files.has(`json/${plural}.json`)).toBe(true);
    }
    const meals = json(files, 'json/meal-entries.json');
    expect(meals.map((m: { description: string }) => m.description)).toEqual(['=HYPERLINK("http://x")']);
    expect(meals[0]).not.toHaveProperty('owner');
    expect(meals[0]).not.toHaveProperty('id');
    expect(meals[0]).toHaveProperty('documentId');
    expect(json(files, 'json/weight-entries.json')).toHaveLength(1);
    // The live types are never in it
    expect([...files.keys()].some((n) => /live/.test(n))).toBe(false);
  });

  it('each file has the sync GET’s keys (less the internal id and the tombstone field)', async () => {
    for (const [plural] of [['meal-entries'], ['weight-entries']]) {
      const got = await request().get(`/api/${plural}`).set(as(u.token));
      expect(got.status).toBe(200);
      const apiKeys = Object.keys(got.body.data[0]).filter((k) => k !== 'id' && k !== 'deletedAt').sort();
      expect([plural, Object.keys(json(files, `json/${plural}.json`)[0]).sort()]).toEqual([plural, apiKeys]);
    }
  });

  it('profile.json is exactly PROFILE_READ_FIELDS, the setting under its neutral key; food-profile.json equals GET', async () => {
    const profile = json(files, 'json/profile.json');
    expect(Object.keys(profile).sort()).toEqual(PROFILE_READ_FIELDS.map((k) => (k === 'eatingDisorderSafe' ? 'hideSomeFoodFeatures' : k)).sort());
    expect(json(files, 'json/food-profile.json')).toEqual(JSON.parse(JSON.stringify(await getFoodProfile(getStrapi(), u.id))));
  });

  it('claude.json: connections and changes, never a token, code or snapshot', () => {
    const claude = json(files, 'json/claude.json');
    expect(claude.connections).toHaveLength(1);
    const text = files.get('json/claude.json')!.toString();
    for (const word of ['token', 'Token', 'snapshot', 'codeHash', 'tokenHash']) expect(text).not.toContain(word);
  });

  it('CSV: a formula in text is escaped, numbers stay numbers, units in the headers', () => {
    const meals = files.get('csv/meals.csv')!.toString();
    expect(meals.split('\r\n')[0]).toBe('documentId,localDate,eatenAt,slot,description,calories,protein_g,source');
    expect(meals).toContain(`"'=HYPERLINK(""http://x"")",200,12,manual`);
    expect(files.get('csv/weights.csv')!.toString()).toMatch(/weight_kg/);
    expect(files.get('csv/weights.csv')!.toString()).toMatch(/,70\.4,manual/);
  });

  it('no photos without ?photos=1; with it, only the owner’s own thumbnails', async () => {
    expect([...files.keys()].some((n) => n.startsWith('photos/'))).toBe(false);
    const own = await meal(u, { description: 'Pictured' });
    await q('api::meal-photo.meal-photo').create({ data: { owner: u.id, mealEntry: own.documentId, mime: 'image/jpeg', width: 1, height: 1, bytes: 3, data: Buffer.from('abc').toString('base64') } });
    const other = await seedUser('Export Pip');
    const theirs = await meal(other);
    await q('api::meal-photo.meal-photo').create({ data: { owner: other.id, mealEntry: theirs.documentId, mime: 'image/jpeg', width: 1, height: 1, bytes: 3, data: Buffer.from('xyz').toString('base64') } });
    await clearExports(u);
    const res = await exportOf(u, '?photos=1');
    const withPhotos = readZip(res.body as Buffer);
    const names = [...withPhotos.keys()].filter((n) => n.startsWith('photos/'));
    expect(names).toEqual([`photos/meals/${own.documentId}.jpg`]);
    expect(withPhotos.get(names[0])!.toString()).toBe('abc');
    expect(Object.keys(json(withPhotos, 'manifest.json').excluded)).not.toContain('meal_photos');
  });
});

describe('the limits and credentials (export.md §1)', () => {
  it('#1079: when the response ends the row is already done, so the next export straight after is 200, not 409', async () => {
    const u = await seedUser('Export Back');
    expect((await exportOf(u)).status).toBe(200);
    // No wait: the row must have left running before the last byte reached the client
    const row = (await q(UID).findOne({ where: { owner: { id: u.id } }, orderBy: { id: 'desc' } })) as { status: string; bytes: number | null };
    expect(row.status).toBe('done');
    expect(row.bytes).toBeGreaterThan(0);
    expect((await exportOf(u)).status).toBe(200);
  });

  it('3 a day, then 429 with retryAfter and Retry-After; one at a time is 409; other query forms are 400', async () => {
    const u = await seedUser('Export Lim');
    for (const query of ['?photos=0', '?photos=true', '?x=1', '?photos=1&x=1']) {
      const res = await request().post(`/api/me/export${query}`).set(as(u.token));
      expect([query, res.status, res.body.error?.details?.code]).toEqual([query, 400, 'invalid_query']);
    }
    await q(UID).create({ data: { owner: u.id, status: 'running', photos: false } });
    const busy = await request().post('/api/me/export').set(as(u.token));
    expect([busy.status, busy.body.error?.details?.code]).toEqual([409, 'export_in_progress']);
    await clearExports(u);
    for (let i = 0; i < 3; i++) expect((await exportOf(u)).status).toBe(200);
    const capped = await request().post('/api/me/export').set(as(u.token));
    expect([capped.status, capped.body.error?.details?.code]).toEqual([429, 'export_rate_limited']);
    expect(capped.body.error.details.retryAfter).toBeGreaterThan(0);
    expect(Number(capped.headers['retry-after'])).toBe(capped.body.error.details.retryAfter);
    // Each export's row: counts and bytes only, never contents
    const rows = await q(UID).findMany({ where: { owner: { id: u.id }, status: 'done' } });
    expect(rows).toHaveLength(3);
    expect(Object.keys(rows[0].counts)).toContain('json/meal-entries.json');
  });

  it('failed and too-large exports don’t use up the 3, but every attempt counts toward 10 a day', async () => {
    const u = await seedUser('Export Retry');
    for (let i = 0; i < 6; i++) await q(UID).create({ data: { owner: u.id, status: i % 2 ? 'failed' : 'too_large', photos: false, finishedAt: new Date() } });
    for (let i = 0; i < 3; i++) expect((await exportOf(u)).status).toBe(200);
    expect((await request().post('/api/me/export').set(as(u.token))).status).toBe(429);
    const v = await seedUser('Export Flaky');
    for (let i = 0; i < 10; i++) await q(UID).create({ data: { owner: v.id, status: 'failed', photos: false, finishedAt: new Date() } });
    const capped = await request().post('/api/me/export').set(as(v.token));
    expect([capped.status, capped.body.error?.details?.code]).toEqual([429, 'export_rate_limited']);
  });

  it('a client that hangs up mid-download stops the build: the row is failed, never left running', async () => {
    const u = await seedUser('Export Quit');
    for (let i = 0; i < 40; i++) await meal(u, { description: `Meal ${i} ${'y'.repeat(2000)}` });
    await new Promise<void>((resolve) => {
      const req = request().post('/api/me/export').set(as(u.token));
      req.on('response', (res: { destroy?: () => void }) => {
        req.abort();
        res.destroy?.();
        resolve();
      });
      req.on('error', () => resolve());
      req.end(() => resolve());
    });
    let status = 'running';
    for (let i = 0; i < 60 && status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 50));
      status = (await q(UID).findMany({ where: { owner: { id: u.id } }, orderBy: { id: 'desc' }, limit: 1 }))[0]?.status ?? 'running';
    }
    // Either the stream was cut (failed) or it had already finished (done): never stuck running
    expect(['failed', 'done']).toContain(status);
  });

  it('an MCP access token is refused', async () => {
    const u = await seedUser('Export Mcp');
    const { raw } = await issueGrant(u, { meals: 'read' });
    const res = await request().post('/api/me/export').set({ Authorization: `Bearer ${raw}` });
    expect([401, 403]).toContain(res.status);
    expect(await q(UID).count({ where: { owner: { id: u.id } } })).toBe(0);
  });

  it('over the row cap: 413 before any byte; past the byte cap mid-stream: the connection is cut with no central directory', async () => {
    const u = await seedUser('Export Big');
    for (let i = 0; i < 3; i++) await meal(u, { description: `Meal ${i} ${'x'.repeat(500)}` });
    getStrapi().config.set('api.export.maxRows', 2);
    try {
      const res = await request().post('/api/me/export').set(as(u.token));
      expect([res.status, res.body.error?.details?.code]).toEqual([413, 'export_too_large']);
    } finally {
      getStrapi().config.set('api.export.maxRows', undefined);
    }
    getStrapi().config.set('api.export.maxBytes', 1500);
    try {
      let body: Buffer | null = null;
      try {
        const res = await exportOf(u);
        body = res.body as Buffer;
      } catch {
        body = null; // the socket was cut
      }
      if (body) expect(() => readZip(body!)).toThrow();
    } finally {
      getStrapi().config.set('api.export.maxBytes', undefined);
    }
    // The row is closed after the cut, asynchronously
    let status = 'running';
    for (let i = 0; i < 40 && status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 50));
      status = (await q(UID).findMany({ where: { owner: { id: u.id } }, orderBy: { id: 'desc' }, limit: 1 }))[0].status;
    }
    expect(status).toBe('too_large');
  });
});

describe('GET /api/me/export (export.md §1, #1039)', () => {
  const getExport = (u: McpUser, query = '') => request().get(`/api/me/export${query}`).set(as(u.token)).buffer(true).parse(binary as never);
  const rowsOf = (u: McpUser) => q(UID).count({ where: { owner: { id: u.id } } });

  it('the same zip and headers as the POST, plus Vary: Authorization; app-config says exportStream', async () => {
    const u = await seedUser('Get Gwen');
    await meal(u);
    const res = await getExport(u, '?photos=1');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/zip/);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers.vary).toMatch(/Authorization/);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="nokaru-export-/);
    expect(json(readZip(res.body as Buffer), 'manifest.json').exportVersion).toBe(1);
    expect((await exportOf(u)).headers.vary).toMatch(/Authorization/);
    expect((await request().get('/api/app-config')).body.exportStream).toBe(true);
  });

  it('the limits are shared: 2 POSTs and 1 GET are the 3, then either is 429; the 409 holds across methods', async () => {
    const u = await seedUser('Get Gus');
    expect((await exportOf(u)).status).toBe(200);
    expect((await exportOf(u)).status).toBe(200);
    expect((await getExport(u)).status).toBe(200);
    const get = await request().get('/api/me/export').set(as(u.token));
    expect([get.status, get.body.error?.details?.code]).toEqual([429, 'export_rate_limited']);
    expect((await request().post('/api/me/export').set(as(u.token))).status).toBe(429);
    const v = await seedUser('Get Vic');
    await q(UID).create({ data: { owner: v.id, status: 'running', photos: false } });
    const busyGet = await request().get('/api/me/export').set(as(v.token));
    expect([busyGet.status, busyGet.body.error?.details?.code]).toEqual([409, 'export_in_progress']);
    await q(UID).deleteMany({ where: { owner: { id: v.id } } });
    const w = await seedUser('Get Wyn');
    await q(UID).create({ data: { owner: w.id, status: 'running', photos: false } });
    const busyPost = await request().post('/api/me/export').set(as(w.token));
    expect([busyPost.status, busyPost.body.error?.details?.code]).toEqual([409, 'export_in_progress']);
  });

  it('HEAD never runs it: 404 or 405, no row and no limit used', async () => {
    const u = await seedUser('Get Hedda');
    const res = await request().head('/api/me/export').set(as(u.token));
    expect([404, 405]).toContain(res.status);
    expect(await rowsOf(u)).toBe(0);
    for (let i = 0; i < 3; i++) expect((await getExport(u)).status).toBe(200);
  });

  it('a credential in the query never authenticates: the same answer as no credential at all; a cookie alone likewise; an MCP token is refused', async () => {
    const u = await seedUser('Get Quinn');
    // The baseline: a GET with no credential (the end-users policy's refusal, AUTHENTICATION_REQUIRED)
    const shape = (res: { status: number; body: { error?: { name?: string; details?: { code?: string } } } }) => [res.status, res.body.error?.name, res.body.error?.details?.code];
    const none = shape(await request().get('/api/me/export'));
    expect(none[0]).not.toBe(200);
    for (const key of ['access_token', 'token', 'jwt']) {
      const withHeader = await request().get(`/api/me/export?${key}=${encodeURIComponent(u.token)}`).set(as(u.token));
      expect([key, withHeader.status, withHeader.body.error?.details?.code]).toEqual([key, 400, 'invalid_query']);
      // QA 3 on #1103: alone, exactly the no-credential answer, so the query token authenticated nothing
      const alone = await request().get(`/api/me/export?${key}=${encodeURIComponent(u.token)}`);
      expect([key, ...shape(alone)]).toEqual([key, ...none]);
    }
    expect(shape(await request().get('/api/me/export').set('Cookie', `jwt=${u.token}`))).toEqual(none);
    const { raw } = await issueGrant(u, { meals: 'read' });
    expect([401, 403]).toContain((await request().get('/api/me/export').set({ Authorization: `Bearer ${raw}` })).status);
    expect(await rowsOf(u)).toBe(0);
    expect((await request().get('/api/me/export?photos=yes').set(as(u.token))).body.error?.details?.code).toBe('invalid_query');
  });

  it('an aborted GET is counted as an aborted POST: failed (or done), never left running', async () => {
    const u = await seedUser('Get Abby');
    for (let i = 0; i < 40; i++) await meal(u, { description: `Meal ${i} ${'z'.repeat(2000)}` });
    await new Promise<void>((resolve) => {
      const req = request().get('/api/me/export').set(as(u.token));
      req.on('response', (res: { destroy?: () => void }) => {
        req.abort();
        res.destroy?.();
        resolve();
      });
      req.on('error', () => resolve());
      req.end(() => resolve());
    });
    let status = 'running';
    for (let i = 0; i < 60 && status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 50));
      status = (await q(UID).findMany({ where: { owner: { id: u.id } }, orderBy: { id: 'desc' }, limit: 1 }))[0]?.status ?? 'running';
    }
    expect(['failed', 'done']).toContain(status);
  });

  it('CORS is unchanged: an unknown origin gets no allow-origin, for the GET or its preflight', async () => {
    const u = await seedUser('Get Cora');
    const get = await request().get('/api/me/export?x=1').set(as(u.token)).set('Origin', 'https://elsewhere.example');
    expect(get.headers['access-control-allow-origin']).toBeUndefined();
    const preflight = await request().options('/api/me/export').set('Origin', 'https://elsewhere.example').set('Access-Control-Request-Method', 'GET');
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
    expect(await rowsOf(u)).toBe(0);
  });

  it('another method is still refused', async () => {
    const u = await seedUser('Get Pia');
    for (const m of ['put', 'delete'] as const) expect([m, [404, 405].includes((await request()[m]('/api/me/export').set(as(u.token))).status)]).toEqual([m, true]);
    expect(await rowsOf(u)).toBe(0);
  });
});
