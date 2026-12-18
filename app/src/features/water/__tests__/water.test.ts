/**
 * Water (owner request): amounts in ml (one decimal, the draft contract) shown in oz or ml; "My
 * containers" and the goal as device settings; entries logged offline through the outbox; and, until
 * the server has `water-entries`, a 404 keeps them pending (never failed) and the pull says nothing.
 */
import Storage from 'expo-sqlite/kv-store';

import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { ApiError } from '@/api/client';
import { enqueue } from '@/data/outbox';
import { outboxCounts } from '@/data/queries';
import { outbox } from '@/data/schema';
import { pickBanner } from '@/features/today/BannerSlot';
import { flush, getPullErrors, resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer } from '@/data/__tests__/fakeServer';
import { useProfile } from '@/state/profile';
import { clearProfilePatch, useProfilePatch } from '@/state/profilePatch';
import { useSession } from '@/state/session';
import { logWater, relogWater, removeWater, totalMl, WaterDayFullError, waterOn } from '../data';
import {
  addContainer,
  defaults,
  editContainer,
  getWaterSettings,
  halfOf,
  MAX_CONTAINERS,
  moveContainer,
  removeContainer,
  resetWaterSettingsForTests,
  setGoal,
  WATER_SETTINGS_KEY,
} from '../settings';
import { formatAmount, fromMl, spokenAmount, toMl } from '../units';

const TZ = 'America/Los_Angeles';
const T0 = Date.parse('2026-12-01T17:00:00.000Z'); // 9:00 in Los Angeles

describe('units', () => {
  it('stores ml to one decimal and shows oz to one decimal or whole ml', () => {
    expect([toMl(8, 'oz'), toMl(16.9, 'oz'), toMl(26, 'oz'), toMl(250, 'ml')]).toEqual([236.6, 499.8, 768.9, 250]);
    expect([fromMl(236.6, 'oz'), fromMl(499.8, 'oz'), fromMl(1892.7, 'oz'), fromMl(499.8, 'ml')]).toEqual([8, 16.9, 64, 500]);
    expect(formatAmount(1892.7, 'oz')).toBe('64 fl oz');
    expect(formatAmount(1900, 'ml')).toBe('1.9 L');
    expect(spokenAmount(236.6, 'oz')).toBe('8 fluid ounces');
    expect(spokenAmount(500, 'ml')).toBe('500 milliliters');
    expect(halfOf(toMl(26, 'oz'))).toBe(384.5);
  });
});

describe('settings: goal and My containers (device-local)', () => {
  beforeEach(() => resetWaterSettingsForTests());

  it('seeds Glass and Bottle and a 64 fl oz goal (250 / 500 ml and 1.9 L for metric)', () => {
    expect(getWaterSettings('oz')).toEqual(defaults('oz'));
    expect(defaults('oz').containers.map((c) => [c.name, fromMl(c.ml, 'oz')])).toEqual([
      ['Glass', 8],
      ['Bottle', 16.9],
    ]);
    expect(fromMl(defaults('oz').goalMl, 'oz')).toBe(64);
    expect(defaults('ml').containers.map((c) => c.ml)).toEqual([250, 500]);
    expect(defaults('ml').goalMl).toBe(1900);
  });

  it('add (up to 6), rename and resize, reorder and delete; saved on the phone', () => {
    expect(addContainer('oz', '  Yeti  ', 26)).toBeNull();
    let s = getWaterSettings('oz');
    expect(s.containers.at(-1)).toMatchObject({ name: 'Yeti', ml: 768.9 });
    moveContainer('oz', s.containers.at(-1)!.id, -1);
    moveContainer('oz', s.containers.at(-1)!.id, -1);
    s = getWaterSettings('oz');
    expect(s.containers.map((c) => c.name)).toEqual(['Yeti', 'Glass', 'Bottle']);
    expect(editContainer('oz', 'glass', 'Tall glass', 12)).toBeNull();
    expect(getWaterSettings('oz').containers[1]).toMatchObject({ name: 'Tall glass', ml: 354.9 });
    removeContainer('oz', 'bottle');
    expect(getWaterSettings('oz').containers.map((c) => c.name)).toEqual(['Yeti', 'Tall glass']);
    // Kept across restarts
    expect(JSON.parse(Storage.getItemSync(WATER_SETTINGS_KEY)!).containers).toHaveLength(2);
    for (let i = 2; i < MAX_CONTAINERS; i++) expect(addContainer('oz', `C${i}`, 10)).toBeNull();
    expect(addContainer('oz', 'Seventh', 10)).toBe('full');
  });

  it('refuses an empty name, a size of 0 or over 5,000 ml, and a goal of 0', () => {
    expect(addContainer('oz', ' ', 8)).toBe('name');
    expect(addContainer('oz', 'Cup', 0)).toBe('amount');
    expect(addContainer('ml', 'Jug', 6000)).toBe('amount');
    expect(setGoal('oz', 0)).toBe(false);
    expect(setGoal('oz', 80)).toBe(true);
    expect(fromMl(getWaterSettings('oz').goalMl, 'oz')).toBe(80);
  });
});

describe('the goal on the profile (#286: it follows the owner across devices)', () => {
  const PROFILE = { units: 'imperial', timezone: TZ, startDate: '2026-11-01' } as unknown as Profile;
  beforeEach(() => {
    resetWaterSettingsForTests();
    clearProfilePatch();
    useProfile.setState({ profile: { ...PROFILE } });
  });
  afterEach(() => {
    clearProfilePatch();
    useProfile.setState({ profile: null });
  });

  it("the profile's goal wins when set; without it (an older server, or never set) the device's", () => {
    expect(getWaterSettings('ml').goalMl).toBe(1900);
    useProfile.setState({ profile: { ...PROFILE, waterGoalMl: 2500 } as Profile });
    expect(getWaterSettings('ml').goalMl).toBe(2500);
    useProfile.setState({ profile: { ...PROFILE, waterGoalMl: null } as Profile });
    expect(getWaterSettings('ml').goalMl).toBe(1900);
    // Out of the profile's bounds (never valid from the server): ignored
    useProfile.setState({ profile: { ...PROFILE, waterGoalMl: 9000 } as unknown as Profile });
    expect(getWaterSettings('ml').goalMl).toBe(1900);
  });

  it('saving a goal keeps it on the device and queues it on the profile in whole ml', () => {
    expect(setGoal('oz', 80)).toBe(true);
    expect(JSON.parse(Storage.getItemSync(WATER_SETTINGS_KEY)!).goalMl).toBe(2365.9);
    expect(useProfilePatch.getState().record?.patch).toEqual({ waterGoalMl: 2366 });
    expect(fromMl(getWaterSettings('oz').goalMl, 'oz')).toBe(80);
  });

  it("refuses a goal outside the profile's 500–6,000 ml, and queues nothing", () => {
    expect(setGoal('ml', 499)).toBe(false);
    expect(setGoal('ml', 6001)).toBe(false);
    expect(setGoal('oz', 16)).toBe(false);
    expect(setGoal('oz', 203)).toBe(false);
    expect(useProfilePatch.getState().record).toBeNull();
    expect(setGoal('ml', 500)).toBe(true);
    expect(setGoal('ml', 6000)).toBe(true);
  });

  it('signed out (no profile): the device keeps it, nothing is queued', () => {
    useProfile.setState({ profile: null });
    expect(setGoal('ml', 2000)).toBe(true);
    expect(getWaterSettings('ml').goalMl).toBe(2000);
    expect(useProfilePatch.getState().record).toBeNull();
  });
});

describe('entries', () => {
  let db: Db;
  beforeEach(() => {
    setClock(() => T0);
    db = createDb('memory');
  });
  afterEach(() => setClock(null));

  it("logs a drink on the phone's day with its op, removes it as a tombstone, and puts it back", async () => {
    const id = await logWater(db, { ml: 499.8, tz: TZ, at: T0 });
    const [row] = waterOn(db, '2026-12-01');
    expect(row).toMatchObject({ clientId: id, amountMl: 499.8, localDate: '2026-12-01', source: 'manual', timeZone: TZ });
    const ops = db.select().from(outbox).all();
    expect(ops.map((o) => [o.entity, o.op])).toEqual([['water_entries', 'create']]);
    expect(ops[0].payload).toMatchObject({ amountMl: 499.8, localDate: '2026-12-01', loggedAt: '2026-12-01T17:00:00.000Z' });
    await logWater(db, { ml: 236.6, tz: TZ, at: T0 + 60_000 });
    expect(totalMl(waterOn(db, '2026-12-01'))).toBe(736.4);
    await removeWater(db, id);
    expect(waterOn(db, '2026-12-01').map((r) => r.amountMl)).toEqual([236.6]);
    await relogWater(db, row);
    expect(waterOn(db, '2026-12-01').map((r) => r.amountMl)).toEqual([499.8, 236.6]);
  });

  it('refuses the 101st drink of a day (the server cap, too_many_water_entries); removed ones free a place', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 100; i++) ids.push(await logWater(db, { ml: 10, tz: TZ, at: T0 + i }));
    await expect(logWater(db, { ml: 10, tz: TZ, at: T0 + 200 })).rejects.toBeInstanceOf(WaterDayFullError);
    await removeWater(db, ids[0]);
    await expect(logWater(db, { ml: 10, tz: TZ, at: T0 + 300 })).resolves.toEqual(expect.any(String));
  });

  it('refuses an amount the contract would refuse', async () => {
    await expect(logWater(db, { ml: 0, tz: TZ, at: T0 })).rejects.toThrow();
    await expect(logWater(db, { ml: 5001, tz: TZ, at: T0 })).rejects.toThrow();
  });
});

describe('before the server has water-entries (404, 405 or any error)', () => {
  let db: Db;
  beforeEach(() => {
    setClock(() => T0);
    resetSyncRuntime();
    useSession.setState({ role: 'Member', expired: false });
    db = createDb('memory');
  });
  afterEach(() => setClock(null));

  /** The fake server, but `water-entries` doesn't exist yet. */
  function serverWithoutWater() {
    const server = createFakeServer();
    const api = (async (path: string, init?: RequestInit) => {
      if (path.startsWith('/api/water-entries')) throw new ApiError('server', { status: 404 });
      return server.api(path, init);
    }) as typeof server.api;
    return { server, api };
  }

  it('keeps water ops pending (not failed), sends everything else, and reports no pull error', async () => {
    const { server, api } = serverWithoutWater();
    await logWater(db, { ml: 236.6, tz: TZ, at: T0 });
    await enqueue(db, { entity: 'day_offs', clientId: 'a2000000-0000-4000-8000-000000000001', op: 'create', payload: { localDate: '2026-12-01', note: null } });
    await syncAll(db, api);
    const ops = db.select().from(outbox).all();
    expect(ops.map((o) => [o.entity, o.status])).toEqual([['water_entries', 'pending']]);
    expect(ops[0].attempts).toBe(1);
    expect(ops[0].nextAttemptAt).not.toBeNull();
    expect(server.rows('day-offs')).toHaveLength(1);
    expect(getPullErrors().has('water_entries')).toBe(false);
  });

  /** `water-entries` answers `status` to everything; the rest of the server works. */
  function serverAnswering(status: number) {
    const server = createFakeServer();
    const api = (async (path: string, init?: RequestInit) => {
      if (path.startsWith('/api/water-entries')) throw new ApiError('server', { status });
      return server.api(path, init);
    }) as typeof server.api;
    return { server, api };
  }

  // QA 2 on #240: a real Strapi without the route answered the POST 405 (Allow: HEAD, GET), and the
  // pass stopped at the water op: the meal behind it never went up. A type ahead of the server must
  // never block the queue, whatever the server answers.
  it.each([404, 405, 501, 500, 502])('a pending water op ahead of a meal (water answers %i): the meal still uploads', async (status) => {
    const { server, api } = serverAnswering(status);
    await logWater(db, { ml: 236.6, tz: TZ, at: T0 });
    await enqueue(db, {
      entity: 'meal_entries',
      clientId: 'a3000000-0000-4000-8000-000000000001',
      op: 'create',
      payload: { eatenAt: '2026-12-01T17:00:00.000Z', localDate: '2026-12-01', slot: 'breakfast', description: 'Oatmeal', source: 'ai', calories: null },
    });
    const ops0 = db.select().from(outbox).all();
    expect(ops0.map((o) => o.entity)).toEqual(['water_entries', 'meal_entries']); // water first in the queue
    const result = await flush(db, api);
    expect(result.stoppedBy).toBeUndefined();
    expect(server.rows('meal-entries')).toHaveLength(1);
    const ops = db.select().from(outbox).all();
    expect(ops.map((o) => [o.entity, o.status])).toEqual([['water_entries', 'pending']]);
    expect(ops[0].nextAttemptAt).not.toBeNull();
  });

  // QA 2 on #240: Today showed "Sync failed, retrying · Retry now" while a drink waited for the server,
  // and Retry couldn't clear it. Waiting for the route isn't a failure.
  it.each([404, 405, 501])('a drink waiting on %i is not "retrying": Today shows no banner', async (status) => {
    const { api } = serverAnswering(status);
    await logWater(db, { ml: 236.6, tz: TZ, at: T0 });
    await flush(db, api);
    const counts = outboxCounts(db);
    expect(counts).toMatchObject({ pending: 1, retrying: 0, failed: 0 });
    expect(pickBanner({ expired: false, offline: false, counts })).toBeNull();
  });

  it('a drink whose last answer was a 500 still counts as retrying (the banner is right then)', async () => {
    const { api } = serverAnswering(500);
    await logWater(db, { ml: 236.6, tz: TZ, at: T0 });
    await flush(db, api);
    const counts = outboxCounts(db);
    expect(counts.retrying).toBe(1);
    expect(pickBanner({ expired: false, offline: false, counts })).toBe('retrying');
  });

  it('only types ahead of the server are left out: a meal that got a 404 on its update still counts', async () => {
    db.insert(outbox)
      .values({ entity: 'meal_entries', clientId: 'a3000000-0000-4000-8000-000000000009', op: 'update', payload: { calories: 1 }, attempts: 1, status: 'pending', createdAt: new Date(T0).toISOString(), lastError: JSON.stringify({ kind: 'server', status: 405 }) })
      .run();
    expect(outboxCounts(db).retrying).toBe(1);
  });

  it.each([404, 405, 501])('the pull says nothing when water-entries answers %i, and the pass is not stopped', async (status) => {
    const { api } = serverAnswering(status);
    const result = await syncAll(db, api);
    expect(result.stoppedBy).toBeUndefined();
    expect(getPullErrors().has('water_entries')).toBe(false);
  });

  it('an update or delete of a drink the server lacks is kept pending too, never blocking', async () => {
    const { server, api } = serverAnswering(405);
    const id = await logWater(db, { ml: 236.6, tz: TZ, at: T0 });
    await removeWater(db, id);
    await enqueue(db, { entity: 'day_offs', clientId: 'a2000000-0000-4000-8000-000000000002', op: 'create', payload: { localDate: '2026-12-01', note: null } });
    const result = await flush(db, api);
    expect(result.stoppedBy).toBeUndefined();
    expect(server.rows('day-offs')).toHaveLength(1);
    expect(db.select().from(outbox).all().every((o) => o.entity !== 'water_entries' || o.status === 'pending')).toBe(true);
  });

  it('once the server has it, the pending drink goes up', async () => {
    const { api } = serverWithoutWater();
    await logWater(db, { ml: 236.6, tz: TZ, at: T0 });
    await flush(db, api);
    expect(db.select().from(outbox).all()).toHaveLength(1);
    // Later: the server has water entries, and the backoff has passed
    setClock(() => T0 + 24 * 3600_000);
    const live = createFakeServer();
    await flush(db, live.api);
    expect(db.select().from(outbox).all()).toHaveLength(0);
    expect(live.rows('water-entries')).toMatchObject([{ amountMl: 236.6, localDate: '2026-12-01' }]);
  });
});
