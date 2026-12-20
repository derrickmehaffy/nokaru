/**
 * gyms sync (docs/contracts/gym.md, `gyms`): a per-user type like every other, with the
 * contract's rules checked before enqueue (strict keys, cost needs a currency, equipment
 * from a newer server kept), the server's (one default, at most 20 live) round-tripped,
 * and `pulledAt` marking the first complete pull.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { GymInput, MAX_GYMS } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';

import { ApiError } from '@/api/client';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { enqueue, ENTITY_TABLES, listFailedOps, listOps, PUSH_ENTITIES } from '@/data/outbox';
import { outbox, syncState } from '@/data/schema';
import { hasPulled } from '@/data/syncMarks';
import {
  type Api,
  ENTITY_FIELDS,
  ENTITY_PATHS,
  flush,
  pull,
  PULL_ENTITIES,
  PULL_PAGE_SIZE,
  resetSyncRuntime,
  syncAll,
} from '@/data/sync';
import { createFakeServer, CrashError, type FakeServer } from '@/data/__tests__/fakeServer';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { useSession } from '@/state/session';
import { createGym, deleteGym } from '../data';
import { FIRST_GYM_ASKED_KEY, firstGymState, markFirstGymPending, shouldAskFirstGym } from '../firstRun';
// Registers the first-pull promotion with core sync, as the root layout does.
import '../syncHooks';
import { gyms } from '../schema';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const T0 = Date.parse('2026-11-29T12:00:00.000Z');
const UUID = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A gym as the app would create it. */
const gym = (over: Record<string, unknown> = {}) => ({
  name: 'Northside Fitness',
  preset: 'big-box',
  equipment: { 'leg-press': {}, dumbbells: { maxLb: 50 } },
  isDefault: false,
  ...over,
});
/** A gym as another device would have POSTed it. */
const serverGym = (n: number, over: Record<string, unknown> = {}) => ({ clientId: UUID(n), ...gym(over) });

let db: Db;
let server: FakeServer;

beforeEach(() => {
  setClock(() => T0);
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
  resetAppConfig();
});

afterEach(() => {
  setClock(null);
  expect(server.violations).toEqual([]);
});

const localGyms = () => db.select().from(gyms).all();
const liveGyms = () => db.select().from(gyms).where(isNull(gyms.deletedAt)).all();
const gets = (path: string) => server.requests.filter((r) => r.method === 'GET' && r.path === path);
const create = (n: number, over: Record<string, unknown> = {}) =>
  enqueue(db, { entity: 'gyms', clientId: UUID(n), op: 'create', payload: gym(over) });

describe('gyms sync wiring', () => {
  it('is a synced entity at gyms, pushed and pulled', () => {
    expect(ENTITY_PATHS.gyms).toBe('gyms');
    expect(PUSH_ENTITIES).toContain('gyms');
    expect(ENTITY_TABLES.gyms).toBe(gyms);
  });

  // gym.md "Setup notes" (#1007): on the server first; App 1's app PR adds it to ENTITY_FIELDS behind
  // app-config `setupNotes` and removes it from this list
  const SERVER_ONLY_GYM_KEYS = ['setupNotes'];

  it('ENTITY_FIELDS.gyms is exactly the GymInput keys plus documentId, updatedAt and deletedAt', () => {
    expect([...ENTITY_FIELDS.gyms].sort()).toEqual(
      [...Object.keys(GymInput.shape).filter((k) => !SERVER_ONLY_GYM_KEYS.includes(k)), 'documentId', 'updatedAt', 'deletedAt'].sort(),
    );
  });

  it('pull requests /api/gyms with keyset params and fields[], never populate', async () => {
    const seeded = server.seed('gyms', serverGym(1));
    await pull(db, server.api, 'gyms');
    await pull(db, server.api, 'gyms');
    const [first, second] = gets('/api/gyms');
    // Without app-config `gymPlates` or `setupNotes` (as here), neither `plates` nor `setupNotes` is asked for.
    const fields = Object.fromEntries(ENTITY_FIELDS.gyms.filter((f) => f !== 'plates' && f !== 'setupNotes').map((f, i) => [`fields[${i}]`, f]));
    expect(first.query).toEqual({
      'sort[0]': 'updatedAt:asc',
      'sort[1]': 'documentId:asc',
      'pagination[start]': '0',
      'pagination[limit]': String(PULL_PAGE_SIZE),
      'pagination[withCount]': 'false',
      ...fields,
    });
    expect(second.query).toEqual({
      'filters[$or][0][updatedAt][$gt]': seeded.updatedAt,
      'filters[$or][1][$and][0][updatedAt][$eq]': seeded.updatedAt,
      'filters[$or][1][$and][1][documentId][$gt]': seeded.documentId,
      ...first.query,
    });
    for (const r of server.requests) expect(Object.keys(r.query).some((k) => k.startsWith('populate'))).toBe(false);
  });

  it('gyms are pulled before workout_sessions', async () => {
    expect(PULL_ENTITIES.indexOf('gyms')).toBeGreaterThanOrEqual(0);
    expect(PULL_ENTITIES.indexOf('gyms')).toBeLessThan(PULL_ENTITIES.indexOf('workout_sessions'));
    await syncAll(db, server.api);
    const order = server.requests.filter((r) => r.method === 'GET').map((r) => r.path);
    expect(order.indexOf('/api/gyms')).toBeLessThan(order.indexOf('/api/workout-sessions'));
  });
});

describe('gyms pull', () => {
  it('pull stores hours and equipment JSON as sent, including an unknown equipment family', async () => {
    const hours = { mon: [{ open: '06:00', close: '12:00' }, { open: '14:00', close: '22:00' }], sun: [] };
    const equipment = { 'leg-curl': { variants: ['seated'] }, treadmill: { maxInclinePct: 15 }, 'rowing-machine': { damper: 5 } };
    // The default, so the first-pull promotion (PM ruling) has nothing to do here.
    const seeded = server.seed('gyms', serverGym(1, { hours, equipment, monthlyCost: 24.99, currency: 'USD', checkIn: 'key-fob', isDefault: true }));
    await pull(db, server.api, 'gyms');
    const [row] = localGyms();
    expect(row).toMatchObject({
      clientId: UUID(1),
      documentId: seeded.documentId,
      hours,
      equipment,
      monthlyCost: 24.99,
      currency: 'USD',
      checkIn: 'key-fob',
      preset: 'big-box',
      isDefault: true,
    });
  });

  it('pull after a remote default change leaves exactly one local default', async () => {
    server.seed('gyms', serverGym(1, { name: 'Home', isDefault: true }));
    const b = server.seed('gyms', serverGym(2, { name: 'Office' }));
    await pull(db, server.api, 'gyms');
    expect(liveGyms().filter((g) => g.isDefault).map((g) => g.name)).toEqual(['Home']);

    // Another device makes Office the default: the server clears Home in the same write.
    server.edit('gyms', b.documentId, { isDefault: true });
    await pull(db, server.api, 'gyms');
    expect(liveGyms().filter((g) => g.isDefault).map((g) => g.name)).toEqual(['Office']);
  });

  it('pulledAt is set for gyms after the first complete pull, even with zero rows', async () => {
    expect(hasPulled(db, 'gyms')).toBe(false);
    await pull(db, server.api, 'gyms');
    expect(hasPulled(db, 'gyms')).toBe(true);
    expect(localGyms()).toEqual([]);
    // Every entity gets it the same way, on a server that has them all (user_recipes is pulled only
    // where the server announces userRecipes: #437; sleep_nights where it announces sleepNights: P7)
    useAppConfig.setState({ userRecipes: true, sleepNights: true, bodyMeasurements: true, liftLibrary: true, trainingPlans: true });
    await syncAll(db, server.api);
    for (const e of PULL_ENTITIES) expect([e, hasPulled(db, e)]).toEqual([e, true]);
  });

  it('pulledAt is not set when the pull fails mid-way', async () => {
    for (let n = 1; n <= PULL_PAGE_SIZE + 1; n++) server.seed('gyms', serverGym(n, { deletedAt: '2026-11-01T00:00:00.000Z' }));
    let getsSeen = 0;
    const flaky: Api = (path, init) => {
      if ((init?.method ?? 'GET') === 'GET' && ++getsSeen === 2) return Promise.reject(new ApiError('server', { status: 500 }));
      return server.api(path, init);
    };
    await expect(pull(db, flaky, 'gyms')).rejects.toBeInstanceOf(ApiError);
    expect(localGyms()).toHaveLength(PULL_PAGE_SIZE); // the first page committed
    expect(hasPulled(db, 'gyms')).toBe(false);
    await pull(db, server.api, 'gyms');
    expect(hasPulled(db, 'gyms')).toBe(true);
  });

  it('two live gyms with the same name both stay (no natural key)', async () => {
    server.seed('gyms', serverGym(1, { name: 'Northside Fitness' }));
    await create(2, { name: 'Northside Fitness' });
    await pull(db, server.api, 'gyms');
    await flush(db, server.api);
    expect(liveGyms().map((g) => g.clientId).sort()).toEqual([UUID(1), UUID(2)]);
    expect(server.liveRows('gyms')).toHaveLength(2);
    expect(listOps(db)).toEqual([]);
  });
});

describe('gyms push', () => {
  it('a gym created offline then edited coalesces into one POST', async () => {
    server.offline = true;
    await create(1);
    expect((await flush(db, server.api)).stoppedBy).toBe('offline');
    await enqueue(db, { entity: 'gyms', clientId: UUID(1), op: 'update', payload: { name: 'Northside 24h', notes: 'Parking at the back' } });
    server.offline = false;
    server.clearRequests();

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.requests.map((r) => r.method)).toEqual(['POST']);
    expect(server.requests[0].path).toBe('/api/gyms');
    expect(server.requests[0].body?.data).toEqual({ clientId: UUID(1), ...gym({ name: 'Northside 24h', notes: 'Parking at the back' }) });
    const [srv] = server.liveRows('gyms');
    expect(localGyms()[0]).toMatchObject({ name: 'Northside 24h', documentId: srv.documentId });
  });

  it('409 on a gym create resolves by clientId like every per-user type', async () => {
    await create(1);
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    server.clearRequests();

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.requests.map((r) => [r.method, r.path])).toEqual([
      ['POST', '/api/gyms'],
      ['GET', '/api/gyms'],
    ]);
    expect(server.requests[1].query['filters[clientId][$eq]']).toBe(UUID(1));
    expect(server.rows('gyms')).toHaveLength(1);
    expect(localGyms()[0].documentId).toBe(server.rows('gyms')[0].documentId);
  });

  it('enqueue refuses a gym with monthlyCost and no currency, writing nothing', async () => {
    await expect(create(1, { monthlyCost: 30 })).rejects.toMatchObject({
      kind: 'invalid',
      issues: [expect.objectContaining({ path: ['currency'] })],
    });
    expect(localGyms()).toEqual([]);
    expect(db.select().from(outbox).all()).toEqual([]);

    // An update carrying a cost needs the currency in the same write.
    await create(1);
    await expect(
      enqueue(db, { entity: 'gyms', clientId: UUID(1), op: 'update', payload: { monthlyCost: 30 } }),
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(localGyms()[0].monthlyCost).toBeNull();
    await enqueue(db, { entity: 'gyms', clientId: UUID(1), op: 'update', payload: { monthlyCost: 30, currency: 'EUR' } });
    expect(localGyms()[0]).toMatchObject({ monthlyCost: 30, currency: 'EUR' });
  });

  it('enqueue refuses an unknown top-level gym key (strict)', async () => {
    await expect(create(1, { doorCode: '1234' })).rejects.toMatchObject({ kind: 'invalid' });
    expect(localGyms()).toEqual([]);
    await create(1);
    await expect(
      enqueue(db, { entity: 'gyms', clientId: UUID(1), op: 'update', payload: { membershipNumber: 'A1' } }),
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(listOps(db)).toHaveLength(1);
  });

  it('enqueue accepts an equipment profile carrying a family the app doesn\'t know', async () => {
    const equipment = { bench: { adjustable: true }, 'rowing-machine': { damper: 5 } };
    await create(1, { equipment });
    expect(localGyms()[0].equipment).toEqual(equipment);
    // A known family is still checked.
    await expect(create(2, { equipment: { dumbbells: { maxLb: 500 } } })).rejects.toMatchObject({ kind: 'invalid' });
    await expect(create(3, { equipment: { bench: { incline: true } } })).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('too_many_gyms 400 fails the op with issues and keeps the local row', async () => {
    for (let n = 1; n <= MAX_GYMS; n++) server.seed('gyms', serverGym(100 + n, { name: `Gym ${n}` }));
    // A tombstoned gym doesn't count: the 20 live ones do.
    server.seed('gyms', serverGym(200, { deletedAt: '2026-11-01T00:00:00.000Z' }));
    await create(1);
    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1 });
    const [op] = listOps(db);
    expect(op).toMatchObject({ entity: 'gyms', clientId: UUID(1), status: 'failed' });
    expect(op.issues).toEqual([expect.objectContaining({ path: ['clientId'] })]);
    expect(JSON.parse(op.lastError ?? '{}')).toMatchObject({ kind: 'invalid', status: 400 });
    expect(localGyms().map((g) => g.clientId)).toEqual([UUID(1)]);
    expect(server.liveRows('gyms')).toHaveLength(MAX_GYMS);
  });

  it('server switch wipe empties gyms', async () => {
    server.seed('gyms', serverGym(1));
    await pull(db, server.api, 'gyms');
    await create(2);
    expect(localGyms()).toHaveLength(2);
    wipeLocal(db);
    expect(localGyms()).toEqual([]);
    expect(db.select().from(outbox).where(and(eq(outbox.entity, 'gyms'))).all()).toEqual([]);
    expect(db.select().from(syncState).all()).toEqual([]);
    expect(hasPulled(db, 'gyms')).toBe(false);
  });
});

describe('gym plates: stored, and synced only behind app-config gymPlates (gym.md "Plates")', () => {
  const PLATES = { unit: 'lb', available: [45, 25, 10], machines: { 'leg-press': { base: 90 } } };
  const fieldsOf = (r: { query: Record<string, string> }) => Object.entries(r.query).filter(([k]) => k.startsWith('fields[')).map(([, v]) => v);
  const pushes = () => server.requests.filter((r) => r.method === 'POST' || r.method === 'PUT');
  const plates = () => localGyms()[0]?.plates;

  it('without the flag: fields[] never ask for plates, and a push leaves the key out (never null)', async () => {
    server.seed('gyms', serverGym(1, { isDefault: true }));
    await pull(db, server.api, 'gyms');
    expect(fieldsOf(gets('/api/gyms')[0])).not.toContain('plates');
    await create(2, { plates: PLATES });
    await enqueue(db, { entity: 'gyms', clientId: UUID(2), op: 'update', payload: { plates: null } });
    await flush(db, server.api);
    await enqueue(db, { entity: 'gyms', clientId: UUID(2), op: 'update', payload: { name: 'Northside', plates: PLATES } });
    await flush(db, server.api);
    expect(pushes().length).toBeGreaterThanOrEqual(2);
    for (const r of pushes()) {
      expect(r.body?.data).not.toHaveProperty('plates');
      expect(fieldsOf(r)).not.toContain('plates');
    }
    // Kept on this device all the same
    expect(db.select().from(gyms).where(eq(gyms.clientId, UUID(2))).get()?.plates).toEqual(PLATES);
  });

  it('with the flag: fields[] ask for plates, and a push sends them (and an explicit null clears)', async () => {
    useAppConfig.setState({ gymPlates: true });
    server.seed('gyms', serverGym(1, { isDefault: true }));
    await pull(db, server.api, 'gyms');
    expect(fieldsOf(gets('/api/gyms')[0])).toContain('plates');
    await create(2, { plates: PLATES });
    await flush(db, server.api);
    const [post] = pushes();
    expect(post.method).toBe('POST');
    expect(post.body?.data.plates).toEqual(PLATES);
    expect(fieldsOf(post)).toContain('plates');
    await enqueue(db, { entity: 'gyms', clientId: UUID(2), op: 'update', payload: { plates: null } });
    await flush(db, server.api);
    expect(pushes().at(-1)?.body?.data).toEqual({ plates: null });
  });

  it('a pull stores plates when the server sends them', async () => {
    useAppConfig.setState({ gymPlates: true });
    server.seed('gyms', serverGym(1, { isDefault: true, plates: PLATES }));
    await pull(db, server.api, 'gyms');
    expect(plates()).toEqual(PLATES);
  });

  it('a pull without the key (an older server, or the flag off) keeps the local value', async () => {
    useAppConfig.setState({ gymPlates: true });
    const seeded = server.seed('gyms', serverGym(1, { isDefault: true, plates: PLATES }));
    await pull(db, server.api, 'gyms');
    expect(plates()).toEqual(PLATES);

    // The server forgets the field (an older server answering this device): the row lacks the key
    server.edit('gyms', seeded.documentId, { name: 'Renamed', plates: undefined });
    await pull(db, server.api, 'gyms');
    expect(localGyms()[0]).toMatchObject({ name: 'Renamed', plates: PLATES });

    // The flag goes off: fields[] stop asking for plates and every row is read again, without them
    useAppConfig.setState({ gymPlates: false });
    server.edit('gyms', seeded.documentId, { name: 'Renamed again' });
    await pull(db, server.api, 'gyms');
    expect(fieldsOf(gets('/api/gyms').at(-1)!)).not.toContain('plates');
    expect(localGyms()[0]).toMatchObject({ name: 'Renamed again', plates: PLATES });
  });

  it('turning the flag on reads every gym again, so plates set elsewhere arrive', async () => {
    server.seed('gyms', serverGym(1, { isDefault: true, plates: PLATES }));
    await pull(db, server.api, 'gyms');
    expect(plates()).toBeNull();
    useAppConfig.setState({ gymPlates: true });
    await pull(db, server.api, 'gyms');
    expect(plates()).toEqual(PLATES);
  });
});

describe('the first gyms pull promotes a default (PM ruling)', () => {
  const live = (clientId: string) => db.select().from(gyms).where(eq(gyms.clientId, clientId)).get()!;
  const gymOps = () => listOps(db).filter((o) => o.entity === 'gyms');

  it('an offline first gym with the switch off, then the first pull: it becomes the default, with one update op', async () => {
    const g = createGym(db, { name: 'Northside Fitness', preset: 'big-box', isDefault: false });
    expect(hasPulled(db, 'gyms')).toBe(false);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    await pull(db, server.api, 'gyms');
    expect(live(g.clientId).isDefault).toBe(true);
    expect(gymOps().map((o) => [o.clientId, o.op, o.payload])).toEqual([[g.clientId, 'update', { isDefault: true }]]);
    await flush(db, server.api);
    expect(server.rows('gyms').find((r) => r.clientId === g.clientId)?.isDefault).toBe(true);
  });

  it('the earliest-created live gym is promoted (creation order, not name), never a deleted one', async () => {
    const gone = createGym(db, { name: 'Aardvark Gym', preset: 'hotel', isDefault: false });
    const beta = createGym(db, { name: 'Beta Gym', preset: 'hotel', isDefault: false });
    const alpha = createGym(db, { name: 'Alpha Gym', preset: 'hotel', isDefault: false });
    deleteGym(db, gone.clientId);
    await flush(db, server.api);
    await pull(db, server.api, 'gyms');
    expect(live(gone.clientId).isDefault).toBe(false);
    expect(live(beta.clientId).isDefault).toBe(true);
    expect(live(alpha.clientId).isDefault).toBe(false);
    expect(gymOps().map((o) => [o.clientId, o.op])).toEqual([[beta.clientId, 'update']]);
  });

  it('a gym the server knows comes before one it has not taken yet', async () => {
    const local = createGym(db, { name: 'Mine, not sent', preset: 'hotel', isDefault: false });
    const theirs = server.seed('gyms', serverGym(7, { name: 'From another device' }));
    await pull(db, server.api, 'gyms');
    expect(live(local.clientId).isDefault).toBe(false);
    expect(liveGyms().find((r) => r.documentId === theirs.documentId)?.isDefault).toBe(true);
    // The unsent create keeps isDefault false; the update is the pulled gym's.
    expect(gymOps().map((o) => [o.clientId, o.op, o.payload?.isDefault])).toEqual([
      [local.clientId, 'create', false],
      [UUID(7), 'update', true],
    ]);
  });

  it('a gym whose create was refused (400) is never promoted and its failed op stays failed', async () => {
    const g = createGym(db, { name: 'Northside Fitness', preset: 'big-box', isDefault: false });
    server.failNextWrite('invalid', 400, [{ path: ['name'], message: 'Rejected' }]);
    await flush(db, server.api);
    const failedBefore = listFailedOps(db);
    expect(failedBefore.map((o) => o.clientId)).toEqual([g.clientId]);
    await pull(db, server.api, 'gyms');
    expect(listFailedOps(db)).toEqual(failedBefore);
    expect(live(g.clientId).isDefault).toBe(false);
    expect(gymOps()).toEqual(failedBefore);
  });

  it('a fresh device: the server holds the only gyms, none default; the first is promoted once', async () => {
    const a = server.seed('gyms', serverGym(1, { name: 'Zeta' }));
    server.seed('gyms', serverGym(2, { name: 'Alpha' }));
    await pull(db, server.api, 'gyms');
    expect(liveGyms().filter((r) => r.isDefault).map((r) => r.documentId)).toEqual([a.documentId]);
    expect(gymOps().map((o) => [o.clientId, o.op, o.payload])).toEqual([[UUID(1), 'update', { isDefault: true }]]);
  });

  describe('over more than one page', () => {
    const seedMany = (defaultAt: number | null) => {
      for (let n = 1; n <= PULL_PAGE_SIZE + 5; n++) server.seed('gyms', serverGym(n, { name: `Gym ${n}`, isDefault: n === defaultAt }));
    };

    it('a default on page 1 and none on the last page: no promotion', async () => {
      seedMany(1);
      await pull(db, server.api, 'gyms');
      expect(gets('/api/gyms')).toHaveLength(2);
      expect(hasPulled(db, 'gyms')).toBe(true);
      expect(liveGyms().filter((r) => r.isDefault).map((r) => r.clientId)).toEqual([UUID(1)]);
      expect(gymOps()).toEqual([]);
    });

    it('no default on any page: exactly one update op, for the first gym', async () => {
      seedMany(null);
      await pull(db, server.api, 'gyms');
      expect(gets('/api/gyms')).toHaveLength(2);
      expect(gymOps().map((o) => [o.clientId, o.op, o.payload])).toEqual([[UUID(1), 'update', { isDefault: true }]]);
      expect(liveGyms().filter((r) => r.isDefault)).toHaveLength(1);
    });
  });

  it('only deleted gyms: nothing is promoted', async () => {
    const g = createGym(db, { name: 'Northside Fitness', preset: 'big-box', isDefault: false });
    await flush(db, server.api);
    deleteGym(db, g.clientId);
    await flush(db, server.api);
    await pull(db, server.api, 'gyms');
    expect(live(g.clientId).isDefault).toBe(false);
    expect(gymOps()).toEqual([]);
  });

  it('a pull that brings a default: no change', async () => {
    const mine = createGym(db, { name: 'Northside Fitness', preset: 'big-box', isDefault: false });
    await flush(db, server.api);
    const theirs = server.seed('gyms', serverGym(7, { name: 'Office', isDefault: true }));
    await pull(db, server.api, 'gyms');
    expect(live(mine.clientId).isDefault).toBe(false);
    expect(liveGyms().find((r) => r.documentId === theirs.documentId)?.isDefault).toBe(true);
    expect(gymOps()).toEqual([]);
  });

  it('a local default already set: no change', async () => {
    const def = createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
    createGym(db, { name: 'Away', preset: 'hotel', isDefault: false });
    await flush(db, server.api);
    await pull(db, server.api, 'gyms');
    expect(live(def.clientId).isDefault).toBe(true);
    expect(gymOps()).toEqual([]);
  });

  it('a second pull: no second promotion', async () => {
    const g = createGym(db, { name: 'Northside Fitness', preset: 'big-box', isDefault: false });
    await flush(db, server.api);
    await pull(db, server.api, 'gyms');
    await flush(db, server.api);
    expect(gymOps()).toEqual([]);
    // Elsewhere the default is turned off; the next pull leaves it off.
    const doc = live(g.clientId).documentId!;
    server.edit('gyms', doc, { isDefault: false });
    await pull(db, server.api, 'gyms');
    expect(live(g.clientId).isDefault).toBe(false);
    expect(gymOps()).toEqual([]);
  });

  it('zero gyms: the first pull promotes nothing', async () => {
    await pull(db, server.api, 'gyms');
    expect(hasPulled(db, 'gyms')).toBe(true);
    expect(gymOps()).toEqual([]);
  });
});

describe('the first-run "Where do you train?" ask is settled by the first gyms pull (QA nit, #79)', () => {
  beforeEach(() => Storage.removeItemSync(FIRST_GYM_ASKED_KEY));

  it('a pending ask whose first pull brings a gym is answered by the pull itself', async () => {
    markFirstGymPending(db);
    expect(firstGymState()).toBe('pending');
    server.seed('gyms', serverGym(1));
    await pull(db, server.api, 'gyms');
    expect(firstGymState()).toBe('done');
  });

  it('deleting every gym before the next check never brings the step back', async () => {
    markFirstGymPending(db);
    server.seed('gyms', serverGym(1));
    await pull(db, server.api, 'gyms');
    for (const g of liveGyms()) deleteGym(db, g.clientId);
    expect(liveGyms()).toHaveLength(0);
    expect(shouldAskFirstGym(db)).toBe(false);
  });

  it('a first pull with no gym leaves it pending, so the step shows', async () => {
    markFirstGymPending(db);
    await pull(db, server.api, 'gyms');
    expect(firstGymState()).toBe('pending');
    expect(shouldAskFirstGym(db)).toBe(true);
  });

  it('an ask first raised after the pull, with a gym already here, is settled at once', async () => {
    server.seed('gyms', serverGym(1));
    await pull(db, server.api, 'gyms');
    markFirstGymPending(db);
    expect(firstGymState()).toBe('done');
  });

  it('a later pull never re-arms or settles an answer (only the first pull runs the step)', async () => {
    await pull(db, server.api, 'gyms'); // first pull: nothing, nothing pending
    markFirstGymPending(db);
    server.seed('gyms', serverGym(1));
    await pull(db, server.api, 'gyms');
    // Not the first pull: still pending, and the gate asks only while there's no live gym
    expect(firstGymState()).toBe('pending');
    expect(shouldAskFirstGym(db)).toBe(false);
  });
});
