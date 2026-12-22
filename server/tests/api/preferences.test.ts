/**
 * preferences.md §8: the synced `preferences` on the profile. Always answered; PATCH merges by key
 * under the owner's lock with per-key times, and answers the merged object; null clears one key;
 * every refusal; a PUT keeps it unless it sends it; app-config; the connector's showBothUnits; a
 * time zone change moves no stored entry.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { preferencesOf } from '../../src/lib/profile';
import { DIST_DIR } from '../helpers/env';

import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';
import { WRITE_ALL, callTool, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const me = async (u: McpUser) => (await request().get('/api/me').set(as(u.token))).body.profile as Record<string, unknown>;
const patch = (u: McpUser, body: Record<string, unknown>) => request().patch('/api/me/profile').set(as(u.token)).send(body);

describe('the profile answer and PATCH (§2)', () => {
  it('always answers preferences and preferencesUpdatedAt, {} until a key is set', async () => {
    const u = await seedUser('Pre Prefs');
    expect(await me(u)).toMatchObject({ preferences: {}, preferencesUpdatedAt: {} });
  });

  it('merges by key: a key set keeps the others; null clears one; each write stamps only its keys; the answer is merged', async () => {
    const u = await seedUser('Mer Merge');
    const a = await patch(u, { preferences: { gymDayLayout: 'list', tickVibrate: false } });
    expect(a.status).toBe(200);
    expect(a.body.preferences).toEqual({ gymDayLayout: 'list', tickVibrate: false });
    const firstTimes = a.body.preferencesUpdatedAt as Record<string, string>;
    expect(Object.keys(firstTimes).sort()).toEqual(['gymDayLayout', 'tickVibrate']);
    await new Promise((r) => setTimeout(r, 5));
    const b = await patch(u, { preferences: { showBothUnits: true } });
    expect(b.body.preferences).toEqual({ gymDayLayout: 'list', tickVibrate: false, showBothUnits: true });
    expect(b.body.preferencesUpdatedAt.gymDayLayout).toBe(firstTimes.gymDayLayout);
    expect(Date.parse(b.body.preferencesUpdatedAt.showBothUnits)).toBeGreaterThan(Date.parse(firstTimes.gymDayLayout));
    const c = await patch(u, { preferences: { tickVibrate: null } });
    expect(c.body.preferences).toEqual({ gymDayLayout: 'list', showBothUnits: true });
    expect(c.body.preferencesUpdatedAt.tickVibrate).toEqual(expect.any(String));
    expect(await me(u)).toMatchObject({ preferences: { gymDayLayout: 'list', showBothUnits: true } });
  });

  it('two PATCHes to different keys at the same moment both land', async () => {
    const u = await seedUser('Par Parallel');
    const keys = [{ showBothUnits: true }, { gymDayLayout: 'swipe' }, { warmupSets: 'off' }, { musicButtons: true }, { checkInLine: true }, { tickVibrate: false }, { rateSets: true }];
    const answers = await Promise.all(keys.map((p) => patch(u, { preferences: p })));
    for (const a of answers) expect(a.status).toBe(200);
    expect(await me(u)).toMatchObject({ preferences: Object.assign({}, ...keys) });
  });

  it('refuses an unknown or device-only key, a wrong type, a value off the list, preferences: null and preferencesUpdatedAt', async () => {
    const u = await seedUser('Ref Refuse');
    for (const body of [
      { preferences: { reminders: true } },
      { preferences: { bodyFigure: 'male' } },
      { preferences: { showBothUnits: 'yes' } },
      { preferences: { gymDayLayout: 'grid' } },
      { preferences: null },
      { preferencesUpdatedAt: { showBothUnits: new Date().toISOString() } },
    ]) {
      expect([JSON.stringify(body), (await patch(u, body)).status]).toEqual([JSON.stringify(body), 400]);
    }
    expect(await me(u)).toMatchObject({ preferences: {} });
  });

  it('a PUT that leaves preferences out keeps them; one that sends them replaces them; preferencesUpdatedAt in a PUT is ignored', async () => {
    const u = await seedUser('Put Putkeeps');
    await patch(u, { preferences: { gymDayLayout: 'swipe', checkInLine: true } });
    const profile = { heightCm: 170, birthDate: '1990-01-01', formulaBasis: 'male', activityLevel: 'sedentary', goalWeightKg: 50, startWeightKg: 60, startDate: '2026-01-01', units: 'metric', timezone: 'UTC', theme: 'dark' };
    const kept = await request().put('/api/me/profile').set(as(u.token)).send({ data: { ...profile, preferencesUpdatedAt: { x: 'y' } } });
    expect(kept.status).toBe(200);
    expect(kept.body.preferences).toEqual({ gymDayLayout: 'swipe', checkInLine: true });
    const replaced = await request().put('/api/me/profile').set(as(u.token)).send({ data: { ...profile, preferences: { showBothUnits: true } } });
    expect(replaced.body.preferences).toEqual({ showBothUnits: true });
    expect(Object.keys(replaced.body.preferencesUpdatedAt)).toEqual(['showBothUnits']);
  });

  it('the Profile schema reads a later key or an off-list value without failing (App 2 on #894); input stays strict', async () => {
    const { Profile, ProfilePatchInput } = await import('../../src/shared/schemas');
    const u = await seedUser('Fwd Forward');
    const profile = await me(u);
    const later = Profile.safeParse({ ...profile, preferences: { showBothUnits: true, futureKey: 1, gymDayLayout: 'grid' }, preferencesUpdatedAt: { futureKey: 'x' } });
    expect(later.success).toBe(true);
    expect(later.success && later.data.preferences?.showBothUnits).toBe(true);
    expect(later.success && later.data.preferences?.gymDayLayout).toBeUndefined();
    expect(ProfilePatchInput.safeParse({ preferences: { futureKey: 1 } }).success).toBe(false);
  });

  it('app-config answers preferences: true', async () => {
    expect((await request().get('/api/app-config')).body.preferences).toBe(true);
  });
});

describe('the connector (§5)', () => {
  it('get_targets and list_water answer showBothUnits beside units; nothing else in them changes', async () => {
    const u = await seedUser('Con Connector');
    const raw = (await issueGrant(u, { ...WRITE_ALL, water: 'read' })).raw;
    const today = new Date().toISOString().slice(0, 10);
    const before = { targets: okOf(await callTool(raw, 'get_targets', {})), water: okOf(await callTool(raw, 'list_water', { from: today, to: today })) };
    expect(before.targets.showBothUnits).toBe(false);
    expect(before.water.showBothUnits).toBe(false);
    await patch(u, { preferences: { showBothUnits: true } });
    const after = { targets: okOf(await callTool(raw, 'get_targets', {})), water: okOf(await callTool(raw, 'list_water', { from: today, to: today })) };
    expect(after.targets.showBothUnits).toBe(true);
    expect(after.water.showBothUnits).toBe(true);
    // The old answers still hold: without showBothUnits, the same as before
    const { showBothUnits: _a, ...targets } = after.targets;
    const { showBothUnits: _b, ...water } = after.water;
    const { showBothUnits: _c, ...targetsBefore } = before.targets;
    const { showBothUnits: _d, ...waterBefore } = before.water;
    expect(targets).toEqual(targetsBefore);
    expect(water).toEqual(waterBefore);
  });
});

describe('the merge takes the owner lock (QA 3’s Q7 on #894)', () => {
  it('a preferences PATCH acquires the local and the shared lock under the user’s key', async () => {
    // The test database serializes transactions, so a timing race can't show a lost update here:
    // pin instead that the merge runs under both locks, in the copy Strapi serves
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the app's own build
    const served = require(path.join(DIST_DIR, 'src/lib/owner-lock')) as typeof import('../../src/lib/owner-lock');
    const local = jest.spyOn(served, 'acquireLocalLock');
    const shared = jest.spyOn(served, 'sharedLockInTransaction');
    try {
      const u = await seedUser('Lok Locked');
      expect((await patch(u, { preferences: { checkInLine: true } })).status).toBe(200);
      const key = `profile-preferences:${u.documentId}`;
      expect(local).toHaveBeenCalledWith(key);
      expect(shared).toHaveBeenCalledWith(expect.anything(), expect.anything(), key);
      // A PATCH without preferences doesn't take it
      local.mockClear();
      expect((await patch(u, { theme: 'dark' })).status).toBe(200);
      expect(local).not.toHaveBeenCalledWith(key);
    } finally {
      local.mockRestore();
      shared.mockRestore();
    }
  });
});

describe('the server’s own reader (QA 3’s Q9 on #894)', () => {
  it('preferencesOf keeps only listed values: an off-list or wrong-typed stored value is not set', () => {
    expect(preferencesOf({ gymDayLayout: 'grid', showBothUnits: 'yes', tickVibrate: false })).toEqual({ tickVibrate: false });
    expect(preferencesOf({ futureKey: 1, warmupSets: 'off' })).toEqual({ warmupSets: 'off' });
    expect(preferencesOf(null)).toEqual({});
    expect(preferencesOf(['x'])).toEqual({});
  });
});

describe('the connector reads showBothUnits alone (§5, Security on #894)', () => {
  it('preferences set without showBothUnits read false, in the reader and get_targets (QA 3’s Q8)', async () => {
    const { ownedReaders } = await import('../../src/lib/owned');
    const u = await seedUser('Unt Untouched');
    await patch(u, { preferences: { gymDayLayout: 'swipe' } });
    const read = ownedReaders(getStrapi())({ userId: u.id, userDocumentId: u.documentId, includeHealthConnect: false, areas: { meals: 'read' } });
    expect(await read.profile(['showBothUnits'])).toMatchObject({ showBothUnits: false });
    const raw = (await issueGrant(u, { ...WRITE_ALL })).raw;
    expect(okOf(await callTool(raw, 'get_targets', {})).showBothUnits).toBe(false);
  });

  it('the profile reader refuses the preferences object and answers only the derived boolean', async () => {
    const { ownedReaders } = await import('../../src/lib/owned');
    const u = await seedUser('Rdr Reader');
    await patch(u, { preferences: { showBothUnits: true, gymDayLayout: 'swipe' } });
    const read = ownedReaders(getStrapi())({ userId: u.id, userDocumentId: u.documentId, includeHealthConnect: false, areas: { meals: 'read' } });
    await expect(read.profile(['preferences'])).rejects.toThrow(/not available/);
    const row = (await read.profile(['units', 'showBothUnits'])) as Record<string, unknown>;
    expect(row).toMatchObject({ units: 'metric', showBothUnits: true });
    expect(row).not.toHaveProperty('preferences');
    expect(JSON.stringify(row)).not.toContain('swipe');
  });
});

describe('the time zone in the app (§6)', () => {
  it('a PATCH of timezone moves no stored entry’s localDate', async () => {
    const u = await seedUser('Tzn Timezone');
    const meal = (await q('api::meal-entry.meal-entry').create({
      data: { owner: u.id, clientId: randomUUID(), eatenAt: '2026-12-10T23:30:00.000Z', localDate: '2026-12-10', slot: 'dinner', description: 'Late', calories: 500, proteinG: 20, source: 'manual' },
    })) as { id: number };
    expect((await patch(u, { timezone: 'Asia/Tokyo' })).status).toBe(200);
    expect(((await getStrapi().db.query('api::meal-entry.meal-entry').findOne({ where: { id: meal.id } })) as { localDate: string }).localDate).toBe('2026-12-10');
  });
});
