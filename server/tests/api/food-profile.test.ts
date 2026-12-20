/**
 * The food profile's endpoints (docs/contracts/food-profile.md §4, §6): one row per user, owner-only,
 * behind FOOD_PROFILE_LIVE (a code switch, on since the privacy line went live, #674).
 */
import path from 'node:path';

import { DIST_DIR } from '../helpers/env';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { foodProfileLive } from '../helpers/food-profile-live';
import { FOOD_PROFILE_LIVE } from '../../src/lib/food-profile';

const FOOD_PROFILE = 'api::food-profile.food-profile';
const URL = '/api/me/food-profile';

// The app runs from dist/ (global setup builds it): its own copy of the lock module is the one in use
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the app's own build, typed from source
const { setInProcessLocks } = require(path.join(DIST_DIR, 'src/lib/owner-lock')) as typeof import('../../src/lib/owner-lock');

type U = { token: string; documentId: string };

const on = () => foodProfileLive(true);
const off = () => foodProfileLive(false);

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  // The shipped value, so no other file sees a switch this one left off
  foodProfileLive(FOOD_PROFILE_LIVE);
  await teardownStrapi();
});

const get = (u: U) => request().get(URL).set(as(u.token));
const patch = (u: U, body: unknown) => request().patch(URL).set(as(u.token)).send(body as object);
const remove = (u: U) => request().delete(URL).set(as(u.token));

const idOf = async (u: U) => ((await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: u.documentId }, select: ['id'] })) as { id: number }).id;
const rowsOf = async (u: U) => getStrapi().db.query(FOOD_PROFILE).count({ where: { ownerId: await idOf(u) } });

/** A set-up profile (made up), so the eating-disorder setting can be stored. */
const PROFILE = {
  sex: 'female',
  heightCm: 165,
  birthDate: '1990-06-15',
  formulaBasis: 'average',
  activityLevel: 'light',
  goalWeightKg: 60,
  startWeightKg: 66,
  startDate: '2026-11-20',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: 7000,
  units: 'metric',
  timezone: 'UTC',
  theme: 'dark',
  favoriteRecipes: [],
};

const EMPTY = {
  cuisines: null,
  proteins: null,
  dairy: null,
  avoid: null,
  textures: null,
  spice: null,
  weeknightMinutes: null,
  equipment: null,
  batchStyle: null,
  lunchRepeat: null,
  notes: null,
  answeredAt: null,
};

it('ships on: FOOD_PROFILE_LIVE is true now the privacy line is live (§8.5, #674)', () => {
  expect(FOOD_PROFILE_LIVE).toBe(true);
});

describe('off (FOOD_PROFILE_LIVE false): not announced, and the endpoints answer 404', () => {
  beforeAll(off);

  it('app-config has no foodProfile, and GET, PATCH and DELETE are 404 with nothing stored', async () => {
    expect((await request().get('/api/app-config')).body).not.toHaveProperty('foodProfile');
    const u = await createUser({ role: 'Member' });
    expect((await get(u)).status).toBe(404);
    expect((await patch(u, { spice: 'mild' })).status).toBe(404);
    expect((await remove(u)).status).toBe(404);
    expect(await rowsOf(u)).toBe(0);
  });
});

describe('on', () => {
  beforeAll(on);
  afterAll(off);

  it('app-config answers foodProfile: true', async () => {
    expect((await request().get('/api/app-config')).body.foodProfile).toBe(true);
  });

  it('Members only: 401 signed out, 403 for Pending', async () => {
    // Signed out: the is-authenticated policy's answer, as on the other /api/me routes
    expect([401, 403]).toContain((await request().get(URL)).status);
    expect([401, 403]).toContain((await request().patch(URL).send({ spice: 'mild' })).status);
    const pending = await createUser({ role: 'Pending' });
    expect((await get(pending)).status).toBe(403);
    expect((await patch(pending, { spice: 'mild' })).status).toBe(403);
    expect((await remove(pending)).status).toBe(403);
  });

  it('null before the first save; {} creates nothing', async () => {
    const u = await createUser({ role: 'Member' });
    expect((await get(u)).body).toEqual({ data: null });
    const empty = await patch(u, {});
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ data: null });
    expect(await rowsOf(u)).toBe(0);
  });

  it('the first PATCH creates it and answers the whole profile, bare or in { data }; every other field null', async () => {
    const u = await createUser({ role: 'Member' });
    const res = await patch(u, { cuisines: ['korean', 'indian'], weeknightMinutes: 45 });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ ...EMPTY, cuisines: ['korean', 'indian'], weeknightMinutes: 45, updatedAt: expect.any(String) });
    const wrapped = await patch(u, { data: { notes: '  Packed lunches for the train.  ' } });
    expect(wrapped.body.data).toMatchObject({ cuisines: ['korean', 'indian'], notes: 'Packed lunches for the train.' });
    expect((await get(u)).body).toEqual(wrapped.body);
    expect(await rowsOf(u)).toBe(1);
  });

  it('an array is replaced whole, null clears a field, and [] is "none of these"', async () => {
    const u = await createUser({ role: 'Member' });
    await patch(u, { proteins: [{ item: 'tofu', rating: 'love' }, { item: 'beef', rating: 'limited' }], textures: ['slimy'], spice: 'mild' });
    const res = await patch(u, { proteins: [{ item: 'lentils', rating: 'like' }], textures: [], spice: null });
    expect(res.body.data).toMatchObject({ proteins: [{ item: 'lentils', rating: 'like' }], textures: [], spice: null });
  });

  it('two devices patching different fields both land; the same field, last write wins', async () => {
    const u = await createUser({ role: 'Member' });
    await patch(u, { spice: 'mild' });
    await patch(u, { batchStyle: 'fresh' });
    await patch(u, { spice: 'hot' });
    expect((await get(u)).body.data).toMatchObject({ spice: 'hot', batchStyle: 'fresh' });
  });

  it('finished: true sets answeredAt from the server clock, alone or with fields; nothing else sets it', async () => {
    const u = await createUser({ role: 'Member' });
    const first = await patch(u, { spice: 'medium' });
    expect(first.body.data.answeredAt).toBeNull();
    const before = Date.now();
    const done = await patch(u, { finished: true });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ spice: 'medium' });
    const at = Date.parse(done.body.data.answeredAt);
    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(at).toBeLessThanOrEqual(Date.now() + 1000);
    // A later edit without it keeps the time
    expect((await patch(u, { spice: 'hot' })).body.data.answeredAt).toBe(done.body.data.answeredAt);
    // With no profile yet, { finished: true } creates one with only answeredAt set
    const fresh = await createUser({ role: 'Member' });
    expect((await patch(fresh, { finished: true })).body.data).toEqual({ ...EMPTY, answeredAt: expect.any(String), updatedAt: expect.any(String) });
  });

  it('refuses unknown keys, the server-set fields and finished: false (400, fields and codes only, never a value)', async () => {
    const u = await createUser({ role: 'Member' });
    await patch(u, { spice: 'mild' });
    for (const body of [{ allergies: 'peanut' }, { answeredAt: '2026-12-10T09:00:00.000Z' }, { updatedAt: '2026-12-10T09:00:00.000Z' }, { finished: false }, { spice: 'mild', ownerId: 1 }]) {
      const res = await patch(u, body);
      expect([JSON.stringify(body), res.status]).toEqual([JSON.stringify(body), 400]);
      expect(res.body.error.details.issues.length).toBeGreaterThan(0);
    }
    const secret = 'Sesame-Secret-Marker';
    const res = await patch(u, { notes: `${secret}\nsecond line` });
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues).toEqual([{ path: ['notes'], code: expect.any(String) }]);
    // Each issue is its field and code only: the mapping is what keeps a sent value out (QA 3 on #673)
    for (const issue of res.body.error.details.issues) expect(Object.keys(issue).sort()).toEqual(['code', 'path']);
    expect(JSON.stringify(res.body)).not.toContain(secret);
    expect((await get(u)).body.data).toMatchObject({ spice: 'mild', notes: null });
  });

  it('refuses what §2 refuses: a duplicate avoid item ignoring case, a value outside a closed set, an over-long list', async () => {
    const u = await createUser({ role: 'Member' });
    expect((await patch(u, { avoid: [{ item: 'Okra', scope: 'any' }, { item: 'OKRA ', scope: 'visible' }] })).status).toBe(400);
    expect((await patch(u, { cuisines: ['klingon'] })).status).toBe(400);
    expect((await patch(u, { equipment: ['oven', 'oven'] })).status).toBe(400);
    expect((await patch(u, { avoid: Array.from({ length: 21 }, (_, i) => ({ item: `item ${i}`, scope: 'any' })) })).status).toBe(400);
    expect(await rowsOf(u)).toBe(0);
  });

  it('owner-only: each user reads and clears only their own', async () => {
    const a = await createUser({ role: 'Member' });
    const b = await createUser({ role: 'Member' });
    await patch(a, { spice: 'hot' });
    expect((await get(b)).body).toEqual({ data: null });
    await patch(b, { spice: 'none' });
    expect((await remove(b)).status).toBe(204);
    expect((await get(a)).body.data.spice).toBe('hot');
  });

  it('DELETE is a hard delete: 204, 204 again, GET answers null, and no row is left', async () => {
    const u = await createUser({ role: 'Member' });
    await patch(u, { spice: 'mild', finished: true });
    expect((await remove(u)).status).toBe(204);
    expect((await remove(u)).status).toBe(204);
    expect((await get(u)).body).toEqual({ data: null });
    expect(await rowsOf(u)).toBe(0);
    expect(await getStrapi().db.query(FOOD_PROFILE).count({ where: { ownerId: await idOf(u) } })).toBe(0);
  });

  it('the eating-disorder setting does not refuse anything on the server (§1: app-only in v1)', async () => {
    const u = await createUser({ role: 'Member' });
    expect((await request().put('/api/me/profile').set(as(u.token)).send(PROFILE)).status).toBe(200);
    expect((await request().patch('/api/me/profile').set(as(u.token)).send({ eatingDisorderSafe: true })).status).toBe(200);
    expect((await patch(u, { spice: 'mild' })).status).toBe(200);
    expect((await get(u)).body.data.spice).toBe('mild');
    expect((await remove(u)).status).toBe(204);
  });

  it('the database itself refuses a second row for the same ownerId (§2: the unique index)', async () => {
    const u = await createUser({ role: 'Member' });
    await patch(u, { spice: 'mild' });
    const id = await idOf(u);
    const second = getStrapi().db.query(FOOD_PROFILE).create({ data: { ownerId: id, spice: 'hot' } });
    await expect(second).rejects.toMatchObject({ message: expect.stringMatching(/UNIQUE constraint failed|duplicate key/i) });
    expect(await rowsOf(u)).toBe(1);
    expect((await get(u)).body.data.spice).toBe('mild');
  });

  it('a create the database refuses as a second row is retried, and the patch lands on the one row (§2)', async () => {
    const u = await createUser({ role: 'Member' });
    const repo = getStrapi().db.query(FOOD_PROFILE);
    const create = jest.spyOn(repo, 'create').mockImplementationOnce(async () => {
      throw Object.assign(new Error('duplicate key value violates unique constraint "food_profiles_owner_id_unique"'), { code: '23505' });
    });
    try {
      const res = await patch(u, { spice: 'mild', batchStyle: 'mix' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ spice: 'mild', batchStyle: 'mix' });
      expect(create).toHaveBeenCalledTimes(2);
    } finally {
      create.mockRestore();
    }
    expect(await rowsOf(u)).toBe(1);
  });

  it('any other create error is not retried', async () => {
    const u = await createUser({ role: 'Member' });
    const repo = getStrapi().db.query(FOOD_PROFILE);
    const create = jest.spyOn(repo, 'create').mockImplementationOnce(async () => {
      throw new Error('connection reset');
    });
    try {
      expect((await patch(u, { spice: 'mild' })).status).toBe(500);
      expect(create).toHaveBeenCalledTimes(1);
    } finally {
      create.mockRestore();
    }
    expect(await rowsOf(u)).toBe(0);
  });

  describe('racing first PATCHes: one row, every patch applied (§2)', () => {
    const race = async () => {
      const u = await createUser({ role: 'Member' });
      const bodies = [{ spice: 'mild' }, { batchStyle: 'fresh' }, { lunchRepeat: 'varied' }, { weeknightMinutes: 30 }, { cuisines: ['thai'] }, { textures: ['gritty'] }];
      const results = await Promise.all(bodies.map((b) => patch(u, b)));
      expect(results.map((r) => r.status)).toEqual(bodies.map(() => 200));
      expect(await rowsOf(u)).toBe(1);
      expect((await get(u)).body.data).toMatchObject({ spice: 'mild', batchStyle: 'fresh', lunchRepeat: 'varied', weeknightMinutes: 30, cuisines: ['thai'], textures: ['gritty'] });
    };

    it('with the in-process lock', race);

    it('without it, as a second instance sees it: the database lock or the unique ownerId', async () => {
      setInProcessLocks(false);
      try {
        await race();
      } finally {
        setInProcessLocks(true);
      }
    });
  });
});
