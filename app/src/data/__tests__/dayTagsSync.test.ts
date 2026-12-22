/**
 * Day tags (day-tags.md, P15) only toward a server that announces `dayTags`: no pull and no push
 * otherwise, so an older server gets no request at all, and a queued tag waits, untouched. With it,
 * a second live row for a taken (localDate, tag) is a 409 `already_exists` the app adopts. Period
 * never reaches the server either way.
 */
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { setDayTag } from '@/features/daytags/data';
import { dayTags } from '@/features/daytags/schema';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { failedCount } from '../outbox';
import { outbox } from '../schema';
import { entityOff, resetSyncRuntime, syncAll } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const AT = '2031-03-20T14:00:00.000Z';
const DAY = '2031-03-20';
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

const tagRequests = () => server.requests.filter((r) => r.path.startsWith('/api/day-tags'));
const queued = () => db.select().from(outbox).all().filter((o) => o.entity === 'day_tags');

it('without dayTags: no request, and a queued tag stays pending, untouched', async () => {
  expect(entityOff('day_tags')).toBe(true);
  await setDayTag(db, DAY, 'travel', true);
  const before = queued();
  expect(before).toHaveLength(1);
  await syncAll(db, server.api);
  expect(tagRequests()).toEqual([]);
  expect(queued()).toEqual(before);
});

it('with dayTags: pulled and pushed as usual; Period sends nothing', async () => {
  useAppConfig.setState({ dayTags: true });
  await setDayTag(db, DAY, 'travel', true);
  await setDayTag(db, DAY, 'period', true);
  await syncAll(db, server.api);
  expect(tagRequests().some((r) => r.method === 'GET')).toBe(true);
  const posts = tagRequests().filter((r) => r.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(JSON.stringify(server.liveRows('day-tags'))).not.toContain('period');
  expect(queued()).toHaveLength(0);
});

it('409 already_exists on (localDate, tag): the server row is adopted, one live row, nothing failed; another tag that day is its own row', async () => {
  useAppConfig.setState({ dayTags: true });
  server.enforceNaturalKeys = true;
  const cid = 'c0000000-0000-4000-8000-000000000031';
  const srv = server.seed('day-tags', { clientId: cid, localDate: DAY, tag: 'travel' });
  // Tagged on this phone before it had pulled the other device's row
  await setDayTag(db, DAY, 'travel', true);
  await setDayTag(db, DAY, 'sore', true);
  await syncAll(db, server.api);
  expect(failedCount(db)).toBe(0);
  const live = db.select().from(dayTags).all().filter((r) => !r.deletedAt);
  expect(live.filter((r) => r.tag === 'travel').map((r) => [r.clientId, r.documentId])).toEqual([[cid, srv.documentId]]);
  expect(live.filter((r) => r.tag === 'sore')).toHaveLength(1);
  expect(server.liveRows('day-tags')).toHaveLength(2);
});
