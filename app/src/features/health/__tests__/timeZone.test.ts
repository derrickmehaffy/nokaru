/**
 * Daily steps carry the phone's IANA zone (server #90: `daily-steps.timeZone`, optional). PM
 * ruling: device-local days, and the row stores the zone they were counted in. readSteps stores
 * the zone it read in; rows from before this change keep a null zone (never backfilled or
 * guessed). The zone is sent in the outbox payload, pulled as is (or null), and carried with the
 * higher total in a clash.
 *
 * Fictional data only. Zones are passed explicitly, so this suite is the same under any TZ.
 */
import Storage from 'expo-sqlite/kv-store';
import { sql } from 'drizzle-orm';

import { USER_ID_KEY } from '@/auth/accountGuard';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { validateInput } from '@/data/inputValidators';
import { listOps } from '@/data/outbox';
import { pull, resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { useSession } from '@/state/session';
import { saveDaySteps, stepsForDay } from '../data';
import { DEV_STEPS_KEY } from '../devSample';
import { setHcForTests } from '../hc';
import { HC_STATE_KEY, resetHealthStateForTests, setHealthState } from '../healthState';
import { dailyStepsCarryOver } from '../merge';
import { readSteps } from '../readSteps';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const NOW = new Date('2026-11-28T20:00:00.000Z');
const UUID = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let db: Db;
let server: FakeServer;
let total = 5000;

beforeEach(() => {
  setClock(() => NOW.getTime());
  resetSyncRuntime();
  db = createDb('memory');
  server = createFakeServer();
  total = 5000;
  Storage.removeItemSync(HC_STATE_KEY);
  Storage.removeItemSync(DEV_STEPS_KEY);
  resetHealthStateForTests();
  Storage.setItemSync(USER_ID_KEY, 'sam1');
  useSession.setState({ role: 'Member', expired: false });
  setHealthState({ connectedAt: '2026-11-28T19:00:00.000Z', lastSyncAt: null, priorityHintSeen: true, userId: 'sam1' });
  setHcForTests({
    hcStatus: async () => 'available',
    hasStepsPermission: async () => true,
    stepsByLocalDay: async (_from, to) => [{ localDate: to, steps: total }],
  });
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
});

describe('the zone on a daily_steps row', () => {
  it.each([
    ['Pacific/Auckland', '2026-11-29'],
    ['America/New_York', '2026-11-28'],
  ])('readSteps stores %s as is and sends it in the create', async (tz, today) => {
    await readSteps(db, { now: NOW, tz });
    expect(stepsForDay(db, today)).toMatchObject({ steps: 5000, timeZone: tz });
    expect(listOps(db).map((o) => o.payload)).toEqual([expect.objectContaining({ localDate: today, timeZone: tz })]);
    await syncAll(db, server.api);
    expect(server.liveRows('daily-steps')).toEqual([expect.objectContaining({ localDate: today, steps: 5000, timeZone: tz })]);
    expect(server.violations).toEqual([]);
  });

  it('an update from readSteps sends the zone with the new total', async () => {
    await readSteps(db, { now: NOW, tz: 'America/New_York' });
    await syncAll(db, server.api);
    server.clearRequests();
    total = 6200;
    await readSteps(db, { now: NOW, tz: 'America/New_York' });
    await syncAll(db, server.api);
    expect(server.requests.filter((r) => r.method === 'PUT').map((r) => r.body?.data)).toEqual([{ steps: 6200, timeZone: 'America/New_York' }]);
  });

  it('a row written before this change keeps its null zone: an unchanged total adds nothing, and nothing is guessed', async () => {
    db.run(sql`insert into daily_steps (clientId, updatedAt, localDate, steps, source) values (${UUID(1)}, '2026-11-27T10:00:00.000Z', '2026-11-28', 5000, 'health_connect')`);
    await readSteps(db, { now: NOW, tz: 'America/New_York' });
    expect(stepsForDay(db, '2026-11-28')?.timeZone).toBeNull();
    expect(listOps(db)).toEqual([]);
  });

  it('a typed-in day (no zone given) sends no zone', () => {
    saveDaySteps(db, { localDate: '2026-11-28', steps: 3000, source: 'manual' });
    expect(stepsForDay(db, '2026-11-28')?.timeZone).toBeNull();
    expect(Object.keys(listOps(db)[0].payload as object).sort()).toEqual(['clientId', 'localDate', 'source', 'steps']);
  });

  it('a pulled row with no zone is stored as null; one with a zone as is', async () => {
    server.seed('daily-steps', { clientId: UUID(1), localDate: '2026-11-26', steps: 4000, source: 'health_connect' });
    server.seed('daily-steps', { clientId: UUID(2), localDate: '2026-11-27', steps: 4500, source: 'health_connect', timeZone: 'Pacific/Auckland' });
    await pull(db, server.api, 'daily_steps');
    expect(stepsForDay(db, '2026-11-26')?.timeZone).toBeNull();
    expect(stepsForDay(db, '2026-11-27')?.timeZone).toBe('Pacific/Auckland');
  });
});

describe('the outbox validator matches what is sent', () => {
  it('a create: clientId, localDate, steps, source and an optional zone; nothing else', () => {
    const create = { clientId: UUID(1), localDate: '2026-11-28', steps: 10, source: 'health_connect' };
    expect(validateInput('daily_steps', create, 'create')).toBeNull();
    expect(validateInput('daily_steps', { ...create, timeZone: 'Pacific/Auckland' }, 'create')).toBeNull();
    expect(validateInput('daily_steps', { ...create, timeZone: 'x'.repeat(65) }, 'create')).not.toBeNull();
    expect(validateInput('daily_steps', { ...create, extra: 1 }, 'create')).not.toBeNull();
  });

  it('an update: only the total, its source and the zone (a day never moves, clientId never changes)', () => {
    expect(validateInput('daily_steps', { steps: 10, timeZone: 'America/New_York' }, 'update')).toBeNull();
    expect(validateInput('daily_steps', { source: 'manual' }, 'update')).toBeNull();
    expect(validateInput('daily_steps', { localDate: '2026-11-28' }, 'update')).not.toBeNull();
    expect(validateInput('daily_steps', { clientId: UUID(1), steps: 10 }, 'update')).not.toBeNull();
  });
});

describe('the clash carry', () => {
  it("carries the higher total's zone with it", () => {
    expect(
      dailyStepsCarryOver({ steps: 6200, source: 'health_connect', timeZone: 'Pacific/Auckland' }, { steps: 5000, source: 'health_connect', timeZone: null }),
    ).toEqual({ steps: 6200, timeZone: 'Pacific/Auckland' });
    // The same zone, or none on the higher row: nothing more is carried
    expect(
      dailyStepsCarryOver({ steps: 6200, source: 'health_connect', timeZone: 'America/New_York' }, { steps: 5000, source: 'health_connect', timeZone: 'America/New_York' }),
    ).toEqual({ steps: 6200 });
    expect(dailyStepsCarryOver({ steps: 6200, source: 'health_connect', timeZone: null }, { steps: 5000, source: 'health_connect', timeZone: 'America/New_York' })).toEqual({ steps: 6200 });
    // A lower total carries nothing, zone included
    expect(dailyStepsCarryOver({ steps: 4000, source: 'health_connect', timeZone: 'Pacific/Auckland' }, { steps: 5000, source: 'health_connect' })).toBeNull();
  });
});
