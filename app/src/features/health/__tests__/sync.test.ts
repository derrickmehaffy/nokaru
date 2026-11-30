/**
 * L2 (PR 13): daily steps as a synced per-user type (`daily-steps`), the local data API that
 * writes them (one live row per localDate), and the clash merge when another device (or an
 * earlier install) already holds the day: the kept row is the server one, or the lower
 * documentId when both are on the server (#83); the higher Health Connect total is carried
 * onto it as an update; the rival is removed.
 *
 * Fictional data only. Clocks are injected, so this suite is the same under any TZ.
 */
import { isNull } from 'drizzle-orm';
import { DailyStepsInput } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { ENTITY_TABLES, listOps, PUSH_ENTITIES } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { ENTITY_FIELDS, ENTITY_PATHS, flush, pull, PULL_ENTITIES, resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { useSession } from '@/state/session';
import { saveDaySteps, stepsForDay } from '../data';
import { setHcForTests } from '../hc';
import { resetHealthStateForTests, setHealthState, HC_STATE_KEY } from '../healthState';
import { readSteps } from '../readSteps';
import Storage from 'expo-sqlite/kv-store';
import { USER_ID_KEY } from '@/auth/accountGuard';
import { dailyStepsCarryOver } from '../merge';
import { dailySteps } from '../schema';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const DAY = '2026-11-28';
const T0 = Date.parse('2026-11-28T20:00:00.000Z');
let clockMs = T0;
const UUID = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const serverSteps = (n: number, over: Record<string, unknown> = {}) => ({
  clientId: UUID(n),
  localDate: DAY,
  steps: 5000,
  source: 'health_connect',
  ...over,
});

let db: Db;
let server: FakeServer;

beforeEach(() => {
  clockMs = T0;
  setClock(() => clockMs);
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});

afterEach(() => {
  setClock(null);
  expect(server.violations).toEqual([]);
});

const ops = () => listOps(db);
const localRows = () => db.select().from(dailySteps).all();
const liveRows = (d: Db = db) => d.select().from(dailySteps).where(isNull(dailySteps.deletedAt)).all();
const writes = () => server.requests.filter((r) => r.method !== 'GET');

describe('daily_steps sync wiring', () => {
  it('is a synced entity at daily-steps, pushed and pulled before the check-ins that read it', () => {
    expect(ENTITY_PATHS.daily_steps).toBe('daily-steps');
    expect(PUSH_ENTITIES).toContain('daily_steps');
    expect(PULL_ENTITIES).toContain('daily_steps');
    expect(PULL_ENTITIES.indexOf('daily_steps')).toBeLessThan(PULL_ENTITIES.indexOf('check_ins'));
    expect(ENTITY_TABLES.daily_steps).toBe(dailySteps);
  });

  // Optional DailyStepsInput keys the server accepts but the app doesn't store or send yet. The app
  // adds a column for each later (timeZone: server PR #90). Only optional keys may be listed here.
  const SERVER_ONLY_OPTIONAL = ['timeZone'];

  it('ENTITY_FIELDS.daily_steps is exactly the DailyStepsInput keys plus the sync columns', () => {
    const keys = Object.keys(DailyStepsInput.shape).filter((k) => !SERVER_ONLY_OPTIONAL.includes(k));
    expect([...ENTITY_FIELDS.daily_steps].sort()).toEqual([...keys, 'documentId', 'updatedAt', 'deletedAt'].sort());
  });

  it('every server-only key is optional in DailyStepsInput, so the app may leave it out', () => {
    const shape = DailyStepsInput.shape as Record<string, { safeParse(v: unknown): { success: boolean } }>;
    for (const key of SERVER_ONLY_OPTIONAL) expect(shape[key]?.safeParse(undefined).success).toBe(true);
  });

  it('pull requests /api/daily-steps with keyset params and fields[], never populate', async () => {
    server.seed('daily-steps', serverSteps(1));
    await pull(db, server.api, 'daily_steps');
    const [get] = server.requests.filter((r) => r.path === '/api/daily-steps');
    expect(Object.keys(get.query).some((k) => k.startsWith('populate'))).toBe(false);
    expect(get.query['pagination[limit]']).toBe('200');
    expect(Object.entries(get.query).filter(([k]) => k.startsWith('fields[')).map(([, v]) => v).sort()).toEqual([...ENTITY_FIELDS.daily_steps].sort());
    expect(liveRows().map((r) => [r.clientId, r.localDate, r.steps])).toEqual([[UUID(1), DAY, 5000]]);
  });

  it('the shared DailyStepsInput is checked strictly before enqueue: an invalid day writes nothing', () => {
    expect(() => saveDaySteps(db, { localDate: '2026-11-28', steps: 100_001, source: 'health_connect' })).toThrow(ApiError);
    expect(() => saveDaySteps(db, { localDate: '28/11/2026', steps: 10, source: 'health_connect' })).toThrow(ApiError);
    expect(localRows()).toEqual([]);
    expect(ops()).toEqual([]);
  });
});

describe('the data API', () => {
  it('a new day is the row and its create op in one go; a changed total is one update; the same total writes nothing', () => {
    const row = saveDaySteps(db, { localDate: DAY, steps: 4200, source: 'health_connect' });
    expect(row).toMatchObject({ localDate: DAY, steps: 4200, source: 'health_connect', documentId: null, deletedAt: null });
    expect(ops().map((o) => [o.op, o.payload])).toEqual([['create', { clientId: row.clientId, localDate: DAY, steps: 4200, source: 'health_connect' }]]);
    saveDaySteps(db, { localDate: DAY, steps: 6120, source: 'health_connect' });
    // Coalesced into the queued create (one op per row)
    expect(ops().map((o) => [o.op, o.payload])).toEqual([['create', { clientId: row.clientId, localDate: DAY, steps: 6120, source: 'health_connect' }]]);
    expect(saveDaySteps(db, { localDate: DAY, steps: 6120, source: 'health_connect' }).steps).toBe(6120);
    expect(ops()).toHaveLength(1);
    expect(stepsForDay(db, DAY)?.steps).toBe(6120);
  });

  it('a synced day changed later is one PUT with only the total, never clientId', async () => {
    saveDaySteps(db, { localDate: DAY, steps: 4200, source: 'health_connect' });
    await syncAll(db, server.api);
    server.clearRequests();
    saveDaySteps(db, { localDate: DAY, steps: 6120, source: 'health_connect' });
    await syncAll(db, server.api);
    expect(writes().map((r) => [r.method, r.body?.data])).toEqual([['PUT', { steps: 6120 }]]);
  });
});

describe('the clash rule (one daily_steps row per localDate)', () => {
  it('one daily_steps row per localDate after a clash with another device', async () => {
    const srv = server.seed('daily-steps', serverSteps(9, { steps: 5000 }));
    saveDaySteps(db, { localDate: DAY, steps: 4000, source: 'health_connect' });
    await pull(db, server.api, 'daily_steps');
    expect(liveRows().map((r) => [r.clientId, r.documentId, r.steps])).toEqual([[UUID(9), srv.documentId, 5000]]);
    // Never sent: the rival is dropped outright, with its op
    expect(localRows()).toHaveLength(1);
    expect(ops()).toEqual([]);
  });

  it('a higher local total wins the clash as an update; a lower one is dropped', async () => {
    const srv = server.seed('daily-steps', serverSteps(9, { steps: 5000 }));
    saveDaySteps(db, { localDate: DAY, steps: 6120, source: 'health_connect' });
    await pull(db, server.api, 'daily_steps');
    expect(liveRows().map((r) => [r.clientId, r.steps])).toEqual([[UUID(9), 6120]]);
    expect(ops().map((o) => [o.clientId, o.op, o.payload])).toEqual([[UUID(9), 'update', { steps: 6120 }]]);
    await syncAll(db, server.api);
    expect(writes().map((r) => [r.method, r.path, r.body?.data])).toEqual([['PUT', `/api/daily-steps/${srv.documentId}`, { steps: 6120 }]]);
    expect(server.liveRows('daily-steps')).toEqual([expect.objectContaining({ clientId: UUID(9), steps: 6120 })]);

    expect(dailyStepsCarryOver({ steps: 4000, source: 'health_connect' }, { steps: 5000, source: 'health_connect' })).toBeNull();
    expect(dailyStepsCarryOver({ steps: 5000, source: 'health_connect' }, { steps: 5000, source: 'health_connect' })).toBeNull();
    expect(dailyStepsCarryOver({ steps: 5200, source: 'health_connect' }, { steps: 5000, source: 'manual' })).toEqual({ steps: 5200, source: 'health_connect' });
  });

  it('both rows on the server (crossed): the lower documentId is kept on every device with the higher total', async () => {
    const dbB = createDb('memory');
    saveDaySteps(db, { localDate: DAY, steps: 6120, source: 'health_connect' });
    await flush(db, server.api);
    saveDaySteps(dbB, { localDate: DAY, steps: 3000, source: 'health_connect' });
    await flush(dbB, server.api);
    const rows = server.rows('daily-steps');
    expect(rows).toHaveLength(2);
    const winnerDoc = [...rows].sort((a, b) => (a.documentId < b.documentId ? -1 : 1))[0].documentId;
    await pull(db, server.api, 'daily_steps');
    await pull(dbB, server.api, 'daily_steps');
    for (let i = 0; i < 2; i++) {
      await syncAll(db, server.api);
      await syncAll(dbB, server.api);
    }
    expect(server.liveRows('daily-steps').map((r) => [r.documentId, r.steps])).toEqual([[winnerDoc, 6120]]);
    for (const d of [db, dbB]) {
      expect(liveRows(d).map((r) => [r.documentId, r.steps])).toEqual([[winnerDoc, 6120]]);
      expect(d.select().from(outbox).all()).toHaveLength(0);
    }
    // idempotent
    server.clearRequests();
    await syncAll(db, server.api);
    await syncAll(dbB, server.api);
    expect(writes()).toEqual([]);
  });

  it('a create refused with 409 already_exists adopts the server day with the higher total, nothing failed', async () => {
    server.enforceNaturalKeys = true;
    const srv = server.seed('daily-steps', serverSteps(9, { steps: 5000 }));
    saveDaySteps(db, { localDate: DAY, steps: 7000, source: 'health_connect' });
    await flush(db, server.api);
    await flush(db, server.api);
    expect(listOps(db).filter((o) => o.status === 'failed')).toHaveLength(0);
    expect(liveRows().map((r) => [r.clientId, r.documentId, r.steps])).toEqual([[UUID(9), srv.documentId, 7000]]);
    expect(server.liveRows('daily-steps')).toEqual([expect.objectContaining({ documentId: srv.documentId, steps: 7000 })]);
    expect(db.select().from(outbox).all()).toHaveLength(0);
  });

  it('a tombstoned server day clashes with nothing', async () => {
    server.seed('daily-steps', serverSteps(9, { deletedAt: '2026-11-28T08:00:00.000Z' }));
    const mine = saveDaySteps(db, { localDate: DAY, steps: 4000, source: 'health_connect' });
    await pull(db, server.api, 'daily_steps');
    expect(liveRows().map((r) => r.clientId)).toEqual([mine.clientId]);
  });
});

describe('two connected phones (review I2)', () => {
  afterEach(() => setHcForTests(null));

  it("each phone's own Health Connect total doesn't ping-pong: the second round sends no PUT", async () => {
    Storage.removeItemSync(HC_STATE_KEY);
    resetHealthStateForTests();
    Storage.setItemSync(USER_ID_KEY, 'sam1');
    setHealthState({ connectedAt: '2026-11-20T09:00:00.000Z', lastSyncAt: null, userId: 'sam1' });
    const dbB = createDb('memory');
    // Phone A's Health Connect has 5,000 for the day, phone B's 3,000 (another priority order)
    const hcWith = (steps: number) =>
      setHcForTests({ hcStatus: async () => 'available', hasStepsPermission: async () => true, stepsByLocalDay: async () => [{ localDate: DAY, steps }] });
    const now = new Date(T0);
    const round = async () => {
      hcWith(5000);
      await readSteps(db, { now, tz: 'UTC' });
      await syncAll(db, server.api);
      hcWith(3000);
      await readSteps(dbB, { now, tz: 'UTC' });
      await syncAll(dbB, server.api);
    };
    await round();
    await round();
    await round();
    server.clearRequests();
    await round();
    expect(writes().filter((r) => r.method === 'PUT')).toEqual([]);
    expect(server.liveRows('daily-steps').map((r) => r.steps)).toEqual([5000]);
    for (const d of [db, dbB]) expect(liveRows(d).map((r) => r.steps)).toEqual([5000]);
  });

  it('a manual day is still replaced by a Health Connect total, even a lower one; no row is created as usual', async () => {
    Storage.removeItemSync(HC_STATE_KEY);
    resetHealthStateForTests();
    Storage.setItemSync(USER_ID_KEY, 'sam1');
    setHealthState({ connectedAt: '2026-11-20T09:00:00.000Z', lastSyncAt: null, userId: 'sam1' });
    saveDaySteps(db, { localDate: DAY, steps: 9000, source: 'manual' });
    setHcForTests({ hcStatus: async () => 'available', hasStepsPermission: async () => true, stepsByLocalDay: async () => [{ localDate: DAY, steps: 4000 }] });
    await readSteps(db, { now: new Date(T0), tz: 'UTC' });
    expect(stepsForDay(db, DAY)).toMatchObject({ steps: 4000, source: 'health_connect' });
  });
});

describe('the account wipe', () => {
  it('a server switch empties daily_steps and their ops', () => {
    saveDaySteps(db, { localDate: DAY, steps: 4000, source: 'health_connect' });
    wipeLocal(db);
    expect(localRows()).toEqual([]);
    expect(ops()).toEqual([]);
  });
});
