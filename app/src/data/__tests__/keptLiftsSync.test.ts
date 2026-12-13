/**
 * Kept lifts (gym.md "Kept lifts") only toward a server that announces `liftLibrary`: no pull and
 * no push otherwise. With it they sync both ways; a second live row for a lift is a 409
 * `already_exists` the app adopts, and "Stop adding this" reaches the server as a tombstone.
 */
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { keepLift, liveKeptLifts, stopKeeping } from '@/features/gym/keptLifts';
import { keptLifts } from '@/features/gym/keptLiftsSchema';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { failedCount } from '../outbox';
import { outbox } from '../schema';
import { entityOff, resetSyncRuntime, syncAll } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

jest.mock('@nokaru/shared', () =>
  jest.requireActual<typeof import('../../features/gym/__tests__/keptLiftsTestCatalog')>('../../features/gym/__tests__/keptLiftsTestCatalog').mockCatalog(),
);

const AT = '2026-12-13T15:00:00.000Z';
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

const keptRequests = () => server.requests.filter((r) => r.path.startsWith('/api/kept-lifts'));
const queued = () => db.select().from(outbox).all().filter((o) => o.entity === 'kept_lifts');

it('without liftLibrary: no request, and a queued keep stays pending, untouched', async () => {
  expect(entityOff('kept_lifts')).toBe(true);
  keepLift(db, 'cat-hip-thrust');
  const before = queued();
  await syncAll(db, server.api);
  expect(keptRequests()).toEqual([]);
  expect(queued()).toEqual(before);
});

it('with liftLibrary: pushed and pulled, and a removal reaches the server as a tombstone', async () => {
  useAppConfig.setState({ liftLibrary: true });
  const row = keepLift(db, 'cat-hip-thrust');
  await syncAll(db, server.api);
  expect(keptRequests().some((r) => r.method === 'POST')).toBe(true);
  expect(queued()).toHaveLength(0);
  expect(server.liveRows('kept-lifts').map((r) => r.exerciseId)).toEqual(['cat-hip-thrust']);
  stopKeeping(db, row.clientId);
  await syncAll(db, server.api);
  expect(server.liveRows('kept-lifts')).toEqual([]);
  expect(failedCount(db)).toBe(0);
});

it('a lift kept on another phone is pulled in', async () => {
  useAppConfig.setState({ liftLibrary: true });
  server.seed('kept-lifts', { clientId: 'c0000000-0000-4000-8000-00000000000a', exerciseId: 'cat-face-pull', addedAt: AT });
  await syncAll(db, server.api);
  expect(liveKeptLifts(db).map((r) => r.exerciseId)).toEqual(['cat-face-pull']);
});

it('409 already_exists on exerciseId: the server row is adopted, one live row, nothing failed', async () => {
  useAppConfig.setState({ liftLibrary: true });
  server.enforceNaturalKeys = true;
  const cid = 'c0000000-0000-4000-8000-00000000000b';
  const srv = server.seed('kept-lifts', { clientId: cid, exerciseId: 'cat-hip-thrust', addedAt: AT });
  // Kept on this phone before it had pulled the other phone's row
  keepLift(db, 'cat-hip-thrust');
  await syncAll(db, server.api);
  expect(failedCount(db)).toBe(0);
  const live = db.select().from(keptLifts).all().filter((r) => !r.deletedAt);
  expect(live.map((r) => [r.clientId, r.documentId])).toEqual([[cid, srv.documentId]]);
  expect(server.liveRows('kept-lifts')).toHaveLength(1);
});
