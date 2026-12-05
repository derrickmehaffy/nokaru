/**
 * One live row per Health Connect record (docs/contracts/activity.md §1 and §3), across phones:
 *  - a second phone's import is refused (409 already_exists) and the server's row adopted;
 *  - a merge PUT refused because an import row holds the record: that row is tombstoned on the
 *    server and the merge sent again, once;
 *  - a merge PUT refused because another Nokaru workout holds it (or a second 409): the merge is
 *    dropped, the workout keeps its own numbers;
 *  - on a pull, a Nokaru workout always beats an import row, never by documentId.
 */
import { eq } from 'drizzle-orm';

import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { activitySessions } from '@/features/activity/schema';
import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { enqueue, failedCount } from '../outbox';
import { outbox } from '../schema';
import { flush, pull, resetSyncRuntime, type Api } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const T0 = Date.parse('2026-12-01T18:00:00.000Z');
const ZEPP = 'com.huami.watch.hmwatchmanager';
const cid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();
const ENRICH = { avgHr: 131, maxHr: 150, activeKcal: null, distanceM: null, from: [ZEPP], readAt: '2026-12-01T10:00:00.000-08:00' };
const fields = (extra: Record<string, unknown> = {}) => ({
  localDate: '2026-12-01',
  type: 'walk',
  startedAt: iso(T0 - 3_600_000),
  endedAt: iso(T0 - 1_800_000),
  movingSeconds: 1800,
  pauses: [],
  distanceM: null,
  feel: null,
  notes: null,
  source: 'nokaru',
  hcRecordId: null,
  hcOrigin: null,
  enrichment: null,
  timeZone: 'America/Los_Angeles',
  ...extra,
});
const imported = (recordId: string) => fields({ source: 'health_connect', hcRecordId: recordId, hcOrigin: ZEPP });

let db: Db;
let server: FakeServer;
beforeEach(() => {
  setClock(() => T0);
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
  server.enforceNaturalKeys = true;
});
afterEach(() => {
  setClock(null);
  expect(server.violations).toEqual([]);
});

const local = (clientId: string) => db.select().from(activitySessions).where(eq(activitySessions.clientId, clientId)).get();
const liveLocal = () => db.select().from(activitySessions).all().filter((r) => !r.deletedAt);
const serverRow = (clientId: string) => server.rows('activity-sessions').find((r) => r.clientId === clientId);
/** Our Nokaru workout, already on the server and pulled. */
const myWorkout = async () => {
  const srv = server.seed('activity-sessions', { clientId: cid(1), ...fields() });
  await pull(db, server.api, 'activity_sessions');
  return srv;
};
const merge = (recordId: string) =>
  enqueue(db, { entity: 'activity_sessions', clientId: cid(1), op: 'update', payload: { hcRecordId: recordId, hcOrigin: ZEPP, enrichment: ENRICH } });

it("a second phone's import of the same record is refused and the server's row adopted", async () => {
  server.seed('activity-sessions', { clientId: cid(9), ...imported('hc-1') });
  await enqueue(db, { entity: 'activity_sessions', clientId: cid(2), op: 'create', payload: imported('hc-1') });
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  expect(liveLocal().map((r) => r.clientId)).toEqual([cid(9)]);
  expect(server.liveRows('activity-sessions')).toHaveLength(1);
});

it('a merge refused because an import row holds the record: that row is tombstoned, the merge lands', async () => {
  await myWorkout();
  server.seed('activity-sessions', { clientId: cid(9), ...imported('hc-1') });
  await merge('hc-1');
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  expect(serverRow(cid(9))?.deletedAt).toBeTruthy();
  expect(serverRow(cid(1))).toMatchObject({ hcRecordId: 'hc-1', hcOrigin: ZEPP, enrichment: ENRICH, deletedAt: null });
  expect(local(cid(9))?.deletedAt).toBeTruthy();
  expect(local(cid(1))?.hcRecordId).toBe('hc-1');
  expect(db.select().from(outbox).all()).toHaveLength(0);
});

it('a merge refused because another Nokaru workout holds the record: the merge is dropped, our numbers stay', async () => {
  await myWorkout();
  server.seed('activity-sessions', { clientId: cid(8), ...fields({ hcRecordId: 'hc-1', hcOrigin: ZEPP }) });
  await merge('hc-1');
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  expect(serverRow(cid(8))).toMatchObject({ hcRecordId: 'hc-1', deletedAt: null });
  expect(serverRow(cid(1))).toMatchObject({ hcRecordId: null, hcOrigin: null, enrichment: ENRICH, deletedAt: null });
  expect(local(cid(1))).toMatchObject({ hcRecordId: null, hcOrigin: null });
  expect(db.select().from(outbox).all()).toHaveLength(0);
});

it('a second 409 after tombstoning an import row is treated the same way: the merge is dropped', async () => {
  await myWorkout();
  const first = server.seed('activity-sessions', { clientId: cid(9), ...imported('hc-1') });
  // Another phone imports the record again right after our tombstone
  const api: Api = async <T,>(path: string, init?: RequestInit) => {
    const res = await server.api<T>(path, init);
    if (init?.method === 'PUT' && path.includes(first.documentId) && !server.rows('activity-sessions').some((r) => r.clientId === cid(7))) {
      server.seed('activity-sessions', { clientId: cid(7), ...imported('hc-1') });
    }
    return res;
  };
  await merge('hc-1');
  await flush(db, api);
  expect(failedCount(db)).toBe(0);
  expect(serverRow(cid(7))).toMatchObject({ hcRecordId: 'hc-1', deletedAt: null });
  expect(serverRow(cid(1))).toMatchObject({ hcRecordId: null, enrichment: ENRICH });
});

describe('pulls: a Nokaru workout always beats an import row', () => {
  it('a pulled Nokaru workout holding the record: our import row goes, nothing of the workout', async () => {
    server.seed('activity-sessions', { clientId: cid(9), ...imported('hc-1') });
    await pull(db, server.api, 'activity_sessions');
    // Another phone merged the record into its workout (and tombstoned the import row it saw)
    server.seed('activity-sessions', { clientId: cid(8), ...fields({ hcRecordId: 'hc-1', hcOrigin: ZEPP }) });
    await pull(db, server.api, 'activity_sessions');
    expect(liveLocal().map((r) => r.clientId)).toEqual([cid(8)]);
    expect(db.select().from(outbox).all().map((o) => [o.clientId, o.op])).toEqual([[cid(9), 'delete']]);
  });

  it('our workout merging the record, and a pulled import row: the import row is stored tombstoned', async () => {
    await myWorkout();
    await merge('hc-1');
    server.seed('activity-sessions', { clientId: cid(9), ...imported('hc-1') });
    await pull(db, server.api, 'activity_sessions');
    expect(liveLocal().map((r) => [r.clientId, r.hcRecordId])).toEqual([[cid(1), 'hc-1']]);
    expect(local(cid(9))?.deletedAt).toBeTruthy();
    // Then the flush converges the server: the import row's delete first, then the merge
    await flush(db, server.api);
    expect(failedCount(db)).toBe(0);
    expect(server.liveRows('activity-sessions').map((r) => [r.clientId, r.hcRecordId])).toEqual([[cid(1), 'hc-1']]);
  });

  it('our workout not on the server yet, merging the record, and a pulled import row: the workout stays (QA mutant on #349)', async () => {
    // Timed and merged offline: its create and the merge are both still queued (no documentId)
    await enqueue(db, { entity: 'activity_sessions', clientId: cid(1), op: 'create', payload: fields() });
    await merge('hc-1');
    expect(local(cid(1))?.documentId).toBeNull();
    server.seed('activity-sessions', { clientId: cid(9), ...imported('hc-1') });
    await pull(db, server.api, 'activity_sessions');
    // The generic rule would drop a never-sent rival (the workout itself); a Nokaru workout always wins
    expect(local(cid(1))).toMatchObject({ deletedAt: null, hcRecordId: 'hc-1' });
    expect(local(cid(9))?.deletedAt).toBeTruthy();
    expect(db.select().from(outbox).all().map((o) => [o.clientId, o.op])).toEqual(
      expect.arrayContaining([
        [cid(1), 'create'],
        [cid(9), 'delete'],
      ]),
    );
    await flush(db, server.api);
    expect(failedCount(db)).toBe(0);
    expect(server.liveRows('activity-sessions').map((r) => [r.clientId, r.hcRecordId])).toEqual([[cid(1), 'hc-1']]);
  });

  it('two workouts on two phones merging one record: ours drops the merge, both workouts stay', async () => {
    await myWorkout();
    await merge('hc-1');
    server.seed('activity-sessions', { clientId: cid(8), ...fields({ hcRecordId: 'hc-1', hcOrigin: ZEPP }) });
    await pull(db, server.api, 'activity_sessions');
    expect(liveLocal().map((r) => [r.clientId, r.hcRecordId]).sort()).toEqual([
      [cid(1), null],
      [cid(8), 'hc-1'],
    ]);
    const [op] = db.select().from(outbox).all();
    expect(op.payload).toEqual({ enrichment: ENRICH });
  });
});

describe('distanceSource: sent and asked for only behind app-config gpsDistance (activity.md §1a)', () => {
  const fieldsOf = (r: { query: Record<string, string> }) => Object.entries(r.query).filter(([k]) => k.startsWith('fields[')).map(([, v]) => v);
  const pushes = () => server.requests.filter((r) => r.method === 'POST' || r.method === 'PUT');
  const gets = () => server.requests.filter((r) => r.method === 'GET' && r.path === '/api/activity-sessions');
  afterEach(() => resetAppConfig());

  it('without the flag: never in fields[] or a body; kept on the phone', async () => {
    await pull(db, server.api, 'activity_sessions');
    expect(fieldsOf(gets()[0])).not.toContain('distanceSource');
    await enqueue(db, { entity: 'activity_sessions', clientId: cid(3), op: 'create', payload: fields({ distanceM: 5012.3, distanceSource: 'gps' }) });
    await flush(db, server.api);
    expect(pushes()).toHaveLength(1);
    expect(pushes()[0].body?.data).not.toHaveProperty('distanceSource');
    expect(pushes()[0].body?.data).toMatchObject({ distanceM: 5012.3 });
    expect(local(cid(3))?.distanceSource).toBe('gps');
  });

  it('with the flag: asked for, and sent with its distance', async () => {
    useAppConfig.setState({ gpsDistance: true });
    await pull(db, server.api, 'activity_sessions');
    expect(fieldsOf(gets()[0])).toContain('distanceSource');
    await enqueue(db, { entity: 'activity_sessions', clientId: cid(3), op: 'create', payload: fields({ distanceM: 5012.3, distanceSource: 'gps' }) });
    await flush(db, server.api);
    expect(pushes()[0].body?.data).toMatchObject({ distanceM: 5012.3, distanceSource: 'gps' });
  });
});

describe('effort: sent and asked for only behind app-config sessionEffort (session-effort.md §3)', () => {
  const fieldsOf = (r: { query: Record<string, string> }) => Object.entries(r.query).filter(([k]) => k.startsWith('fields[')).map(([, v]) => v);
  const pushes = () => server.requests.filter((r) => r.method === 'POST' || r.method === 'PUT');
  const gets = () => server.requests.filter((r) => r.method === 'GET' && r.path === '/api/activity-sessions');
  afterEach(() => resetAppConfig());

  it('without the flag: never in fields[] or a body (not even null); kept on the phone', async () => {
    await pull(db, server.api, 'activity_sessions');
    expect(fieldsOf(gets()[0])).not.toContain('effort');
    await enqueue(db, { entity: 'activity_sessions', clientId: cid(3), op: 'create', payload: fields({ effort: 7 }) });
    await enqueue(db, { entity: 'activity_sessions', clientId: cid(3), op: 'update', payload: { effort: null } });
    await flush(db, server.api);
    for (const r of pushes()) expect(r.body?.data).not.toHaveProperty('effort');
    expect(local(cid(3))?.effort).toBeNull();
  });

  it('with the flag: asked for and sent; a pull without the key keeps the local rating', async () => {
    useAppConfig.setState({ sessionEffort: true });
    await pull(db, server.api, 'activity_sessions');
    expect(fieldsOf(gets()[0])).toContain('effort');
    await enqueue(db, { entity: 'activity_sessions', clientId: cid(3), op: 'create', payload: fields({ effort: 7 }) });
    await flush(db, server.api);
    expect(pushes()[0].body?.data).toMatchObject({ effort: 7 });
    // An older server that answers without the key: the rating here stays
    useAppConfig.setState({ sessionEffort: false });
    const row = server.rows('activity-sessions').find((r) => r.clientId === cid(3))!;
    delete (row as Record<string, unknown>).effort;
    await pull(db, server.api, 'activity_sessions');
    expect(local(cid(3))?.effort).toBe(7);
  });
});
