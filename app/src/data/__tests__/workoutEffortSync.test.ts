/**
 * A gym session's effort (P13, session-effort.md §3) syncs only behind app-config `sessionEffort`,
 * like an activity's (activitySync.test.ts): off, `effort` is never in `fields[]` for
 * /api/workout-sessions nor in any push body, not even null; on, it is asked for and sent; a pull
 * without the key keeps the rating on the phone (QA 1 on #452).
 */
import { eq } from 'drizzle-orm';

import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { workoutSessions } from '@/features/gym/schema';
import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { enqueue } from '../outbox';
import { flush, pull, resetSyncRuntime } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const T0 = Date.parse('2026-12-02T20:30:00.000Z');
const CID = 'b0000000-0000-4000-8000-000000000001';
const SESSION = {
  localDate: '2026-12-02',
  startedAt: '2026-12-02T18:00:00.000Z',
  endedAt: '2026-12-02T18:50:00.000Z',
  sequenceNo: 1,
  planWeek: 1,
  sets: [],
  cardio: [],
};

let db: Db;
let server: FakeServer;
beforeEach(() => {
  setClock(() => T0);
  resetSyncRuntime();
  resetAppConfig();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});
afterEach(() => {
  setClock(null);
  resetAppConfig();
  expect(server.violations).toEqual([]);
});

const fieldsOf = (r: { query: Record<string, string> }) => Object.entries(r.query).filter(([k]) => k.startsWith('fields[')).map(([, v]) => v);
const pushes = () => server.requests.filter((r) => (r.method === 'POST' || r.method === 'PUT') && r.path.startsWith('/api/workout-sessions'));
const gets = () => server.requests.filter((r) => r.method === 'GET' && r.path === '/api/workout-sessions');
const local = () => db.select().from(workoutSessions).where(eq(workoutSessions.clientId, CID)).get();

it('without the flag: never in fields[] or a body (not even null); kept on the phone', async () => {
  await pull(db, server.api, 'workout_sessions');
  expect(fieldsOf(gets()[0])).not.toContain('effort');
  await enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'create', payload: { ...SESSION, effort: 7 } });
  await enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'update', payload: { effort: 9 } });
  await flush(db, server.api);
  expect(pushes().length).toBeGreaterThan(0);
  for (const r of pushes()) expect(r.body?.data).not.toHaveProperty('effort');
  expect(local()?.effort).toBe(9);
});

it('with the flag: asked for and sent; a pull without the key keeps the local rating', async () => {
  useAppConfig.setState({ sessionEffort: true });
  await pull(db, server.api, 'workout_sessions');
  expect(fieldsOf(gets()[0])).toContain('effort');
  await enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'create', payload: { ...SESSION, effort: 7 } });
  await flush(db, server.api);
  expect(pushes()[0].body?.data).toMatchObject({ effort: 7 });
  // An older server that answers without the key: the rating here stays
  useAppConfig.setState({ sessionEffort: false });
  const row = server.rows('workout-sessions').find((r) => r.clientId === CID)!;
  delete (row as Record<string, unknown>).effort;
  server.edit('workout-sessions', row.documentId as string, { notes: 'touched' });
  await pull(db, server.api, 'workout_sessions');
  expect(local()?.notes).toBe('touched');
  expect(local()?.effort).toBe(7);
});
