/**
 * The barcode lookup (docs/contracts/foods-barcode.md): POST /api/foods/barcode, the cache, the limits,
 * the flag, and barcode and dataSource on My foods. OFF is a fake client: no network.
 */
import fixture from '../fixtures/off/cheerios-v3.4.json';
import { OFF_FAKE_CODES } from '../../src/lib/off-fake';
import { consumeRate } from '../../src/lib/shared-attempts';
import type { OffClient, OffFetch } from '../../src/services/off';
import { BarcodeLookupResult } from '../../src/shared/schemas';
import { uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const LOOKUP = '/api/foods/barcode';
const FOODS = '/api/my-foods';
const CACHE = 'api::food-product-cache.food-product-cache';
const ATTEMPT = 'api::attempt.attempt';
const CHEERIOS = '0016000275287';

type User = { token: string; documentId: string };
let A: User;

/** A fake OFF: records each code, answers from `next`. */
const calls: string[] = [];
let next: (code: string) => OffFetch | Promise<OffFetch> = () => ({ kind: 'found', raw: fixture });
const fakeOff: OffClient = {
  async fetch(code) {
    calls.push(code);
    return next(code);
  },
};
const service = () => getStrapi().service('api::food-lookup.food-lookup') as unknown as { use(c: OffClient | null): void; settled(): Promise<unknown> };

beforeAll(async () => {
  process.env.NOKARU_OFF_CONTACT = 'ops@example.org';
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  service().use(fakeOff);
});
afterAll(async () => {
  delete process.env.NOKARU_OFF_CONTACT;
  await teardownStrapi();
});
beforeEach(async () => {
  // A background refresh started by the previous test finishes before anything is reset, so it
  // can't call OFF or write the cache during this one (QA 3 on #416: a Postgres-only flake)
  await service().settled();
  calls.length = 0;
  next = () => ({ kind: 'found', raw: fixture });
  await getStrapi().db.query(CACHE).deleteMany({});
  // Fresh limits for every case
  await getStrapi().db.query(ATTEMPT).deleteMany({ where: { scope: { $in: ['barcode-minute', 'barcode-day', 'off-budget'] } } });
});

const lookup = (code: unknown, user: User | null = A, body?: unknown) => {
  const req = request().post(LOOKUP);
  return (user ? req.set(as(user.token)) : req).send(body ?? { data: { code } });
};

describe('the lookup (§1)', () => {
  it('found: the product, the ODbL source built from the digits, a day not a time, private', async () => {
    const res = await lookup(CHEERIOS);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = BarcodeLookupResult.parse(res.body);
    expect(body).toMatchObject({
      found: true,
      barcode: CHEERIOS,
      name: 'Cheerios',
      perServing: { kcal: 140, proteinG: 5 },
      complete: true,
      source: { name: 'Open Food Facts', licence: 'ODbL', url: `https://world.openfoodfacts.org/product/${CHEERIOS}` },
      fetchedOn: new Date().toISOString().slice(0, 10),
    });
    expect(calls).toEqual([CHEERIOS]);
  });

  it.each([
    ['a bad check digit', { data: { code: '0016000275288' } }],
    ['9 digits', { data: { code: '123456789' } }],
    ['a number', { data: { code: 16000275287 } }],
    ['another key', { data: { code: CHEERIOS, owner: 'x' } }],
    ['no data', {}],
  ])('%s: 400 invalid_barcode, OFF never called, nothing counted', async (_n, body) => {
    const res = await lookup(null, A, body);
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('invalid_barcode');
    expect(calls).toHaveLength(0);
    expect(await getStrapi().db.query(ATTEMPT).count({ where: { scope: 'barcode-minute' } })).toBe(0);
  });

  it('a GET with the code in the path does not exist (security on #404)', async () => {
    expect([404, 405]).toContain((await request().get(`${LOOKUP}/${CHEERIOS}`).set(as(A.token))).status);
  });

  it('anonymous and Pending: 403, as on every member route; never calls OFF', async () => {
    expect((await lookup(CHEERIOS, null)).status).toBe(403);
    const pending = await createUser({ role: 'Pending' });
    expect((await lookup(CHEERIOS, pending)).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('not found: 200 found false, remembered for a day, then asked again', async () => {
    next = () => ({ kind: 'not_found' });
    expect((await lookup(CHEERIOS)).body).toEqual({ found: false, barcode: CHEERIOS });
    expect((await lookup(CHEERIOS)).body).toEqual({ found: false, barcode: CHEERIOS });
    expect(calls).toHaveLength(1);
    await getStrapi().db.query(CACHE).updateMany({ where: {}, data: { notFoundUntil: new Date(Date.now() - 1000) } });
    next = () => ({ kind: 'found', raw: fixture });
    expect((await lookup(CHEERIOS)).body.found).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('a product with no name is not found', async () => {
    next = () => ({ kind: 'found', raw: { product: { product_name: '' } } });
    expect((await lookup(CHEERIOS)).body).toEqual({ found: false, barcode: CHEERIOS });
  });

  it('OFF unavailable or unreadable: 503 lookup_unavailable with Retry-After, never cached', async () => {
    for (const answer of [{ kind: 'unavailable' }, { kind: 'found', raw: '<html>' }] as OffFetch[]) {
      next = () => answer;
      const res = await lookup(CHEERIOS);
      expect(res.status).toBe(503);
      expect(res.body.error.details.code).toBe('lookup_unavailable');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(await getStrapi().db.query(CACHE).count({})).toBe(0);
    }
    next = () => ({ kind: 'found', raw: fixture });
    expect((await lookup(CHEERIOS)).status).toBe(200);
  });

  it('off without NOKARU_OFF_CONTACT: 503, OFF never called, nothing counted', async () => {
    delete process.env.NOKARU_OFF_CONTACT;
    try {
      const res = await lookup(CHEERIOS);
      expect(res.status).toBe(503);
      expect(res.body.error.details.code).toBe('lookup_unavailable');
      expect(calls).toHaveLength(0);
      expect(await getStrapi().db.query(ATTEMPT).count({ where: { scope: 'barcode-minute' } })).toBe(0);
    } finally {
      process.env.NOKARU_OFF_CONTACT = 'ops@example.org';
    }
  });
});

describe('the cache (§2)', () => {
  it('one row per product as a GTIN-14, no owner or user; a 12-digit scan of it is a hit', async () => {
    await lookup(CHEERIOS);
    const rows = (await getStrapi().db.query(CACHE).findMany({})) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0].barcode).toBe('00016000275287');
    expect(Object.keys(rows[0])).not.toEqual(expect.arrayContaining(['owner']));
    expect(JSON.stringify(rows[0])).not.toContain(A.documentId);
    const again = await lookup('016000275287');
    expect(again.body).toMatchObject({ found: true, barcode: '016000275287', source: { url: 'https://world.openfoodfacts.org/product/016000275287' } });
    expect(calls).toHaveLength(1);
  });

  it('stale (over 30 days): answered at once from the cache, refreshed in the background', async () => {
    await lookup(CHEERIOS);
    await getStrapi().db.query(CACHE).updateMany({ where: {}, data: { fetchedAt: new Date(Date.now() - 31 * 86_400_000) } });
    const stale = await lookup(CHEERIOS);
    expect(stale.body.fetchedOn).toBe(new Date(Date.now() - 31 * 86_400_000).toISOString().slice(0, 10));
    await service().settled();
    expect(calls).toHaveLength(2);
    expect((await lookup(CHEERIOS)).body.fetchedOn).toBe(new Date().toISOString().slice(0, 10));
    expect(calls).toHaveLength(2);
  });

  it('a stale refresh that fails keeps the cached product', async () => {
    await lookup(CHEERIOS);
    await getStrapi().db.query(CACHE).updateMany({ where: {}, data: { fetchedAt: new Date(Date.now() - 31 * 86_400_000) } });
    next = () => ({ kind: 'unavailable' });
    expect((await lookup(CHEERIOS)).body.found).toBe(true);
    await service().settled();
    // Still stale, so this lookup starts another refresh: wait for it too
    expect((await lookup(CHEERIOS)).body.name).toBe('Cheerios');
    await service().settled();
  });
});

describe('limits (§3)', () => {
  it('10 a minute per user, cache hits included; the 11th is 429 with Retry-After; another user is unaffected', async () => {
    const user = await createUser({ role: 'Member' });
    for (let i = 0; i < 10; i++) expect((await lookup(CHEERIOS, user)).status).toBe(200);
    const over = await lookup(CHEERIOS, user);
    expect(over.status).toBe(429);
    expect(over.body.error.details.code).toBe('too_many_lookups');
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    expect(calls).toHaveLength(1);
    expect((await lookup(CHEERIOS)).status).toBe(200);
  });

  it('200 a day per user: past it, 429 even with the minute fresh; another user is unaffected (QA 3 on #416)', async () => {
    const user = await createUser({ role: 'Member' });
    // The day's count at 200, through the same shared store the endpoint counts in
    for (let i = 0; i < 200; i++) await consumeRate(getStrapi(), 'barcode-day', user.documentId, 200, 86_400_000);
    const over = await lookup(CHEERIOS, user);
    expect(over.status).toBe(429);
    expect(over.body.error.details.code).toBe('too_many_lookups');
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(60);
    expect(calls).toHaveLength(0);
    expect((await lookup(CHEERIOS)).status).toBe(200);
  });

  it('the counts are on hashed keys: no row holds the user id or the barcode', async () => {
    await lookup(CHEERIOS);
    const rows = await getStrapi().db.query(ATTEMPT).findMany({ where: { scope: { $in: ['barcode-minute', 'barcode-day', 'off-budget'] } } });
    expect(rows.length).toBeGreaterThan(0);
    const text = JSON.stringify(rows);
    expect(text).not.toContain(A.documentId);
    expect(text).not.toContain('275287');
  });

  it('12 OFF reads a minute across the server: the 13th miss is 503, a cache hit still answers', async () => {
    // 13 distinct valid EAN-13s
    const codes = Array.from({ length: 13 }, (_, i) => {
      const body = `400000000${String(i).padStart(3, '0')}`;
      const sum = [...body].reverse().reduce((t, d, j) => t + Number(d) * (j % 2 === 0 ? 3 : 1), 0);
      return `${body}${(10 - (sum % 10)) % 10}`;
    });
    const users = await Promise.all([1, 2].map(() => createUser({ role: 'Member' })));
    const statuses: number[] = [];
    for (const [i, code] of codes.entries()) statuses.push((await lookup(code, users[Math.floor(i / 7)])).status);
    expect(statuses.slice(0, 12)).toEqual(Array(12).fill(200));
    expect(statuses[12]).toBe(503);
    expect(calls).toHaveLength(12);
    expect((await lookup(codes[0])).status).toBe(200);
  });

  it('nothing logged names the barcode', async () => {
    const lines: string[] = [];
    const log = getStrapi().log as unknown as Record<string, (...a: unknown[]) => void>;
    const saved = { ...log };
    for (const level of ['error', 'warn', 'info', 'http', 'debug']) log[level] = (...a: unknown[]) => void lines.push(a.map(String).join(' '));
    try {
      await lookup(CHEERIOS);
      next = () => ({ kind: 'unavailable' });
      await lookup('96385074');
    } finally {
      Object.assign(log, saved);
    }
    expect(lines.join('\n')).not.toMatch(/275287|96385074/);
  });
});

describe('OFF_FAKE (§5): local device tests without a contact or OFF', () => {
  it('announced and answering the fixed set; the error code is 503 and never cached', async () => {
    delete process.env.NOKARU_OFF_CONTACT;
    process.env.OFF_FAKE = '1';
    service().use(null);
    try {
      expect((await request().get('/api/app-config')).body.barcodeLookup).toBe(true);
      expect((await lookup(OFF_FAKE_CODES.full)).body).toMatchObject({ found: true, name: 'Test oat bar', complete: true });
      expect((await lookup(OFF_FAKE_CODES.caloriesOnly)).body).toMatchObject({ found: true, perServing: null, complete: false });
      expect((await lookup(OFF_FAKE_CODES.notFound)).body).toEqual({ found: false, barcode: OFF_FAKE_CODES.notFound });
      const down = await lookup(OFF_FAKE_CODES.unavailable);
      expect(down.status).toBe(503);
      expect(down.body.error.details.code).toBe('lookup_unavailable');
      expect(await getStrapi().db.query(CACHE).count({ where: { barcode: OFF_FAKE_CODES.unavailable.padStart(14, '0') } })).toBe(0);
      expect(calls).toHaveLength(0);
    } finally {
      delete process.env.OFF_FAKE;
      process.env.NOKARU_OFF_CONTACT = 'ops@example.org';
      service().use(fakeOff);
    }
  });
});

describe('the flag (§5)', () => {
  it('barcodeLookup: true only while NOKARU_OFF_CONTACT is set', async () => {
    expect((await request().get('/api/app-config')).body.barcodeLookup).toBe(true);
    delete process.env.NOKARU_OFF_CONTACT;
    try {
      expect((await request().get('/api/app-config')).body).not.toHaveProperty('barcodeLookup');
    } finally {
      process.env.NOKARU_OFF_CONTACT = 'ops@example.org';
    }
  });
});

describe('barcode and dataSource on My foods (§4)', () => {
  const FOOD = { name: 'Cheerios', servingSize: '39 g', kcalPerServing: 140, proteinPerServing: 5, source: 'label' };
  const create = (over: Record<string, unknown> = {}) => request().post(FOODS).set(as(A.token)).send({ data: { clientId: uuid(), ...FOOD, ...over } });
  const put = (id: string, data: Record<string, unknown>) => request().put(`${FOODS}/${id}`).set(as(A.token)).send({ data });

  it('stored and returned with a label food; a manual one or a data source without a barcode is 400', async () => {
    const res = await create({ barcode: CHEERIOS, dataSource: 'openfoodfacts' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ barcode: CHEERIOS, dataSource: 'openfoodfacts' });
    const manual = await create({ source: 'manual', barcode: CHEERIOS });
    expect(manual.status).toBe(400);
    expect(manual.body.error.details.code).toBe('barcode_without_label');
    const noCode = await create({ dataSource: 'openfoodfacts' });
    expect(noCode.status).toBe(400);
    expect(noCode.body.error.details.code).toBe('data_source_without_barcode');
    expect((await create({ barcode: '0016000275288' })).status).toBe(400);
  });

  it('a barcode and a switch to manual at once never leave a barcode on a manual food (security on #416)', async () => {
    for (let round = 0; round < 5; round++) {
      const id = (await create()).body.data.documentId as string;
      await Promise.all([put(id, { source: 'manual', nutrients: null }), put(id, { barcode: CHEERIOS })]);
      const row = (await getStrapi().db.query('api::my-food.my-food').findOne({ where: { documentId: id } })) as { source: string; barcode: string | null };
      expect(row.source === 'manual' && row.barcode !== null).toBe(false);
    }
  });

  it('a PUT that omits them keeps them; null clears; manual clears both; a data source left without a barcode is 400', async () => {
    const id = (await create({ barcode: CHEERIOS, dataSource: 'openfoodfacts' })).body.data.documentId as string;
    expect((await put(id, { name: 'Cheerios, honey' })).body.data).toMatchObject({ barcode: CHEERIOS, dataSource: 'openfoodfacts' });
    const orphan = await put(id, { barcode: null });
    expect(orphan.status).toBe(400);
    expect(orphan.body.error.details.code).toBe('data_source_without_barcode');
    expect((await put(id, { barcode: null, dataSource: null })).body.data).toMatchObject({ barcode: null, dataSource: null });
    const again = (await create({ barcode: CHEERIOS, dataSource: 'openfoodfacts' })).body.data.documentId as string;
    expect((await put(again, { source: 'manual', nutrients: null })).body.data).toMatchObject({ source: 'manual', barcode: null, dataSource: null });
  });
});

describe('the caller’s own My foods first (package-photos.md §3a, #952)', () => {
  const food = (u: User, barcode: string, over: Record<string, unknown> = {}) =>
    request()
      .post(FOODS)
      .set(as(u.token))
      .send({ data: { clientId: uuid(), name: 'Oat bar', servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, source: 'label', barcode, ...over } });
  const look = (u: User, code: string, myFoods?: true) =>
    request()
      .post(LOOKUP)
      .set(as(u.token))
      .send({ data: { code, ...(myFoods ? { myFoods } : {}) } });

  it('a saved food is found by its own barcode, with no Open Food Facts call, answering only its id', async () => {
    const u = await createUser({ role: 'Member' });
    const saved = await food(u, CHEERIOS);
    expect(saved.status).toBe(201);
    const res = await look(u, CHEERIOS, true);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ found: true, barcode: CHEERIOS, myFood: { documentId: saved.body.data.documentId } });
    expect(calls).toHaveLength(0);
  });

  it('the other length of the same GTIN finds it (a 12-digit scan, a 13-digit save)', async () => {
    const u = await createUser({ role: 'Member' });
    const saved = await food(u, CHEERIOS);
    const res = await look(u, CHEERIOS.slice(1), true);
    expect(res.body.myFood).toEqual({ documentId: saved.body.data.documentId });
  });

  it('with two foods on one barcode, the most recently updated wins', async () => {
    const u = await createUser({ role: 'Member' });
    await food(u, CHEERIOS, { name: 'Older' });
    const newer = await food(u, CHEERIOS, { name: 'Newer' });
    expect((await look(u, CHEERIOS, true)).body.myFood.documentId).toBe(newer.body.data.documentId);
  });

  it('another user’s food and a tombstoned food are never found: the lookup goes on to Open Food Facts', async () => {
    const owner = await createUser({ role: 'Member' });
    const other = await createUser({ role: 'Member' });
    const saved = await food(owner, CHEERIOS);
    const res = await look(other, CHEERIOS, true);
    expect(res.body.myFood).toBeUndefined();
    expect(res.body.found).toBe(true);
    expect(calls).toEqual([CHEERIOS]);
    await request()
      .put(`${FOODS}/${saved.body.data.documentId}`)
      .set(as(owner.token))
      .send({ data: { deletedAt: new Date().toISOString() } });
    expect((await look(owner, CHEERIOS, true)).body.myFood).toBeUndefined();
  });

  it('without the flag the answer is today’s, even with a saved food', async () => {
    const u = await createUser({ role: 'Member' });
    await food(u, CHEERIOS);
    const res = await look(u, CHEERIOS);
    expect(res.body.myFood).toBeUndefined();
    expect(BarcodeLookupResult.safeParse(res.body).success).toBe(true);
  });

  it('a hit still counts as a lookup (foods-barcode.md §3)', async () => {
    const u = await createUser({ role: 'Member' });
    await food(u, CHEERIOS);
    for (let i = 0; i < 10; i += 1) expect((await look(u, CHEERIOS, true)).status).toBe(200);
    const over = await look(u, CHEERIOS, true);
    expect(over.status).toBe(429);
    expect(over.body.error.details.code).toBe('too_many_lookups');
  });

  it('myFoods takes only true: anything else is a 400, as an unknown key', async () => {
    const u = await createUser({ role: 'Member' });
    const res = await request().post(LOOKUP).set(as(u.token)).send({ data: { code: CHEERIOS, myFoods: false } });
    expect(res.status).toBe(400);
  });
});
