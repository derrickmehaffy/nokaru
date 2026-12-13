import { TYPES, uuid } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const PATH = '/api/gyms';
const gym = TYPES.find((t) => t.name === 'gym')!;

let A: { token: string; documentId: string };
let B: { token: string; documentId: string };
let pending: { token: string; documentId: string };

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
  pending = await createUser({ role: 'Pending' });
});

afterAll(async () => {
  await teardownStrapi();
});

const create = (token: string, over: Record<string, unknown> = {}) =>
  request().post(PATH).set(as(token)).send({ data: { ...gym.input(), ...over } });

/** The caller's live gyms, as the app's pull sees them. */
const liveGyms = async (token: string) => {
  const res = await request().get(PATH).set(as(token)).query({ filters: { deletedAt: { $null: true } }, pagination: { start: 0, limit: 200 } });
  return res.body.data as Array<{ documentId: string; isDefault: boolean; updatedAt: string }>;
};
const defaults = async (token: string) => (await liveGyms(token)).filter((g) => g.isDefault).map((g) => g.documentId);

const issueCodes = (body: { error?: { details?: { code?: string } } }) => body.error?.details?.code;

it('a Member creates a gym: every field comes back, equipment defaults to bodyweight, not default', async () => {
  const res = await create(A.token, { equipment: undefined, preset: undefined });
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ name: 'Downtown Gym', location: 'Downtown', equipment: {}, isDefault: false, deletedAt: null });
  expect(res.body.data).not.toHaveProperty('owner');
});

it('Pending and anonymous callers get 403, and nothing is stored', async () => {
  const before = await getStrapi().db.query('api::gym.gym').count();
  expect((await create(pending.token)).status).toBe(403);
  expect((await request().get(PATH)).status).toBe(403);
  expect(await getStrapi().db.query('api::gym.gym').count()).toBe(before);
});

describe('one default gym per owner', () => {
  let user: { token: string; documentId: string };
  beforeEach(async () => {
    user = await createUser({ role: 'Member' });
  });

  it('making B the default clears A, and A moves in the pull', async () => {
    const a = await create(user.token, { isDefault: true });
    const b = await create(user.token);
    const aBefore = a.body.data.updatedAt as string;
    await new Promise((r) => setTimeout(r, 5));
    const res = await request().put(`${PATH}/${b.body.data.documentId}`).set(as(user.token)).send({ data: { isDefault: true } });
    expect(res.body.data.isDefault).toBe(true);
    expect(await defaults(user.token)).toEqual([b.body.data.documentId]);
    const aAfter = (await liveGyms(user.token)).find((g) => g.documentId === a.body.data.documentId)!;
    expect(aAfter.updatedAt > aBefore).toBe(true);
  });

  it('creating a new default clears the old one', async () => {
    await create(user.token, { isDefault: true });
    const second = await create(user.token, { isDefault: true });
    expect(await defaults(user.token)).toEqual([second.body.data.documentId]);
  });

  it('concurrent default writes leave exactly one default', async () => {
    const gyms = await Promise.all(Array.from({ length: 4 }, () => create(user.token)));
    await Promise.all(
      gyms.map((g) => request().put(`${PATH}/${g.body.data.documentId}`).set(as(user.token)).send({ data: { isDefault: true } })),
    );
    expect(await defaults(user.token)).toHaveLength(1);
  });

  it("another user's default is untouched", async () => {
    const other = await createUser({ role: 'Member' });
    const theirs = await create(other.token, { isDefault: true });
    await create(user.token, { isDefault: true });
    expect(await defaults(other.token)).toEqual([theirs.body.data.documentId]);
  });

  it('a tombstoned default is no longer default, and leaves none', async () => {
    const a = await create(user.token, { isDefault: true });
    const res = await request().put(`${PATH}/${a.body.data.documentId}`).set(as(user.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect(res.body.data.isDefault).toBe(false);
    expect(await defaults(user.token)).toEqual([]);
  });

  it('zero gyms and no default are fine', async () => {
    expect(await liveGyms(user.token)).toEqual([]);
  });
});

describe('route rules', () => {
  it('a monthly cost without a currency is 400 currency_required, on create and on update', async () => {
    const res = await create(A.token, { monthlyCost: 25, currency: null });
    expect(res.status).toBe(400);
    expect(issueCodes(res.body)).toBe('currency_required');

    const ok = await create(A.token, { monthlyCost: 25, currency: 'USD' });
    expect(ok.status).toBe(201);
    const clear = await request().put(`${PATH}/${ok.body.data.documentId}`).set(as(A.token)).send({ data: { currency: null } });
    expect(clear.status).toBe(400);
    const both = await request().put(`${PATH}/${ok.body.data.documentId}`).set(as(A.token)).send({ data: { currency: null, monthlyCost: null } });
    expect(both.status).toBe(200);
  });

  it('the 21st live gym is 400 too_many_gyms; a tombstone frees a place', async () => {
    const user = await createUser({ role: 'Member' });
    const made: string[] = [];
    for (let i = 0; i < 20; i += 1) made.push((await create(user.token, { name: `Gym ${i}` })).body.data.documentId);
    const res = await create(user.token);
    expect(res.status).toBe(400);
    expect(issueCodes(res.body)).toBe('too_many_gyms');
    await request().put(`${PATH}/${made[0]}`).set(as(user.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect((await create(user.token)).status).toBe(201);
  });
});

it('the cap holds under concurrent creates: 12 live + 12 at once leaves exactly 20 (QA #33)', async () => {
  const user = await createUser({ role: 'Member' });
  for (let i = 0; i < 12; i += 1) expect((await create(user.token, { name: `Gym ${i}` })).status).toBe(201);
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => create(user.token, { name: `Rush ${i}` })));
  const statuses = results.map((r) => r.status).sort();
  expect(statuses.filter((s) => s === 201)).toHaveLength(8);
  expect(statuses.filter((s) => s === 400)).toHaveLength(4);
  for (const r of results.filter((x) => x.status === 400)) expect(issueCodes(r.body)).toBe('too_many_gyms');
  expect(await liveGyms(user.token)).toHaveLength(20);
});

it.each<[string, Record<string, unknown>]>([
  ['equipment with an unknown family', { equipment: { rowing: {} } }],
  ['equipment with a bad attribute', { equipment: { dumbbells: { maxLb: 500 } } }],
  ['overlapping hours', { hours: { mon: [{ open: '06:00', close: '12:00' }, { open: '11:00', close: '14:00' }] } }],
  ['a check-in code', { checkIn: '1234' }],
])('%s → 400', async (_label, patch) => {
  const res = await create(A.token, patch);
  expect(res.status).toBe(400);
  expect(res.body.error.name).toBe('ValidationError');
});

it("B can't read, change or tombstone A's gym, and B's list never shows it", async () => {
  const mine = await create(A.token, { clientId: uuid(), name: 'Only A' });
  const id = mine.body.data.documentId as string;
  expect((await request().get(`${PATH}/${id}`).set(as(B.token))).status).toBe(404);
  expect([403, 404]).toContain((await request().put(`${PATH}/${id}`).set(as(B.token)).send({ data: { isDefault: true } })).status);
  expect((await liveGyms(B.token)).map((g) => g.documentId)).not.toContain(id);
});

it('the lift library families (1.9) are stored and returned; an older app’s PUT without equipment keeps them; a bad attribute is 400', async () => {
  const equipment = { barbell: {}, rack: { safeties: true }, kettlebells: { maxLb: 50 }, 'calf-raise': { variants: ['seated'] }, 'pullup-bar': {} };
  const res = await create(A.token, { equipment });
  expect(res.status).toBe(201);
  expect(res.body.data.equipment).toEqual(equipment);
  const id = res.body.data.documentId as string;
  const renamed = await request().put(`${PATH}/${id}`).set(as(A.token)).send({ data: { name: 'Renamed' } });
  expect(renamed.status).toBe(200);
  expect(renamed.body.data.equipment).toEqual(equipment);
  const bad = await request().put(`${PATH}/${id}`).set(as(A.token)).send({ data: { equipment: { rack: { safeties: 'yes' } } } });
  expect(bad.status).toBe(400);
  expect(JSON.stringify(bad.body)).not.toContain('yes');
});

describe('plates (gym.md "Plates")', () => {
  const equipment = { 'leg-press': {}, 'chest-press': {}, dumbbells: { maxLb: 50 } };
  const plates = { unit: 'lb', available: [5, 45, 2.5, 25], machines: { 'leg-press': { base: 90 }, 'chest-press': { base: 0 } } };
  const put = (token: string, id: string, data: Record<string, unknown>) => request().put(`${PATH}/${id}`).set(as(token)).send({ data });
  const stored = async (id: string) => (await getStrapi().db.query('api::gym.gym').findOne({ where: { documentId: id } })).plates;

  it('stored with the sizes high to low, and returned', async () => {
    const res = await create(A.token, { equipment, plates });
    expect(res.status).toBe(201);
    expect(res.body.data.plates).toEqual({ ...plates, available: [45, 25, 5, 2.5] });
  });

  it('a machine the gym doesn’t have is 400 plates_without_equipment, on a create and a PUT', async () => {
    const res = await create(A.token, { equipment: { dumbbells: {} }, plates });
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('plates_without_equipment');
    const ok = (await create(A.token, { equipment: { 'leg-press': {} } })).body.data.documentId as string;
    const bad = await put(A.token, ok, { plates });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.code).toBe('plates_without_equipment');
  });

  it('an update without plates leaves them; one that removes a family drops its entry; null clears', async () => {
    const id = (await create(A.token, { equipment, plates })).body.data.documentId as string;
    expect((await put(A.token, id, { name: 'Renamed', hours: null })).status).toBe(200);
    expect(await stored(id)).toEqual({ ...plates, available: [45, 25, 5, 2.5] });
    // An app ≤ 1.4 (or a preset change) sends new equipment without plates
    expect((await put(A.token, id, { equipment: { 'chest-press': {}, dumbbells: {} }, preset: null })).status).toBe(200);
    expect(await stored(id)).toEqual({ unit: 'lb', available: [45, 25, 5, 2.5], machines: { 'chest-press': { base: 0 } } });
    expect((await put(A.token, id, { plates: null })).status).toBe(200);
    expect(await stored(id)).toBeNull();
  });

  it('never stores another key: __proto__, constructor or an unknown family is 400', async () => {
    for (const machines of [JSON.parse('{"__proto__":{"base":1}}'), { constructor: { base: 1 } }, { cable: { base: 0 } }]) {
      const res = await create(A.token, { equipment, plates: { unit: 'lb', available: [45], machines } });
      expect(res.status).toBe(400);
    }
  });

  it('another user’s gym: 404, nothing changed', async () => {
    const id = (await create(A.token, { equipment, plates })).body.data.documentId as string;
    expect((await put(B.token, id, { plates: null })).status).toBe(404);
    expect(await stored(id)).not.toBeNull();
  });

  it('a removal and a plates update at once never leave a machine the gym doesn’t have', async () => {
    for (let round = 0; round < 5; round++) {
      const id = (await create(A.token, { equipment, plates: { unit: 'lb', available: [45], machines: { 'chest-press': { base: 0 } } } })).body.data.documentId as string;
      await Promise.all([put(A.token, id, { equipment: { 'chest-press': {} } }), put(A.token, id, { plates: { unit: 'lb', available: [45], machines: { 'leg-press': { base: 90 } } } })]);
      const gymRow = await getStrapi().db.query('api::gym.gym').findOne({ where: { documentId: id } });
      for (const family of Object.keys(gymRow.plates?.machines ?? {})) expect(Object.keys(gymRow.equipment)).toContain(family);
    }
  });
});
