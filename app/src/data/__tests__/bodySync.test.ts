/**
 * Body measurements (body-measurements.md, P10) only toward a server that announces
 * `bodyMeasurements`: no pull and no push otherwise, so an older server gets no request at all. A
 * queued measurement waits, untouched. With it, a second row for a taken `localDate` is a 409
 * `already_exists` that the app adopts: one live row, nothing failed.
 */
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { bodyMeasurements } from '@/features/progress/body/schema';
import { saveMeasurement } from '@/features/progress/body/data';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { failedCount } from '../outbox';
import { outbox } from '../schema';
import { entityOff, resetSyncRuntime, syncAll } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const AT = '2026-12-02T14:00:00.000Z';
let db: Db;
let server: FakeServer;

beforeEach(() => {
  setClock(() => Date.parse(AT));
  resetSyncRuntime();
  resetAppConfig();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});
afterEach(() => setClock(null));

const bodyRequests = () => server.requests.filter((r) => r.path.startsWith('/api/body-measurements'));
const queued = () => db.select().from(outbox).all().filter((o) => o.entity === 'body_measurements');

it('without bodyMeasurements: no request, and a queued measurement stays pending, untouched', async () => {
  expect(entityOff('body_measurements')).toBe(true);
  saveMeasurement(db, { localDate: '2026-12-02', measuredAt: AT, values: { waistCm: 96.5 } });
  const before = queued();
  expect(before).toHaveLength(1);
  await syncAll(db, server.api);
  expect(bodyRequests()).toEqual([]);
  expect(queued()).toEqual(before);
});

it('with bodyMeasurements: pulled and pushed as usual', async () => {
  useAppConfig.setState({ bodyMeasurements: true });
  expect(entityOff('body_measurements')).toBe(false);
  saveMeasurement(db, { localDate: '2026-12-02', measuredAt: AT, values: { waistCm: 96.5 } });
  await syncAll(db, server.api);
  expect(bodyRequests().some((r) => r.method === 'GET')).toBe(true);
  expect(bodyRequests().some((r) => r.method === 'POST')).toBe(true);
  expect(queued()).toHaveLength(0);
});

it('409 already_exists on localDate: the server row is adopted, one live row, nothing failed', async () => {
  useAppConfig.setState({ bodyMeasurements: true });
  server.enforceNaturalKeys = true;
  const cid = 'c0000000-0000-4000-8000-000000000009';
  const srv = server.seed('body-measurements', { clientId: cid, localDate: '2026-12-02', measuredAt: AT, waistCm: 97, hipsCm: null, chestCm: null, armCm: null, thighCm: null, armSide: null });
  // Measured on this phone before it had pulled the other device's row
  saveMeasurement(db, { localDate: '2026-12-02', measuredAt: AT, values: { waistCm: 96.5 } });
  await syncAll(db, server.api);
  expect(failedCount(db)).toBe(0);
  const live = db.select().from(bodyMeasurements).all().filter((r) => !r.deletedAt);
  expect(live.map((r) => [r.clientId, r.documentId])).toEqual([[cid, srv.documentId]]);
  expect(server.liveRows('body-measurements')).toHaveLength(1);
});
