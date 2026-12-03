/**
 * A gym session's repeat and routine fields (P14 phase 2, gym-repeats.md §4, §6) sync only behind
 * app-config `gymRepeats`, like `effort` (workoutEffortSync.test.ts): off, `repeatOf`, `routineId`
 * and `routineName` are never in `fields[]` for /api/workout-sessions nor in any push body, not
 * even null; on, they are asked for and sent; a pull without the keys keeps the local values.
 */
import { eq } from 'drizzle-orm';

import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { workoutSessions } from '@/features/gym/schema';
import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { enqueue } from '../outbox';
import { flush, pull, requestFields, resetSyncRuntime } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const T0 = Date.parse('2026-12-02T20:30:00.000Z');
const CID = 'b0000000-0000-4000-8000-000000000001';
const SOURCE = 'b0000000-0000-4000-8000-000000000002';
const ROUTINE = 'c0000000-0000-4000-8000-000000000003';
const KEYS = ['repeatOf', 'routineId', 'routineName'] as const;
const SESSION = {
  localDate: '2026-12-02',
  startedAt: '2026-12-02T18:00:00.000Z',
  endedAt: '2026-12-02T18:50:00.000Z',
  sequenceNo: 12,
  planWeek: 3,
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
  expect(requestFields('workout_sessions')).not.toEqual(expect.arrayContaining([...KEYS]));
  await pull(db, server.api, 'workout_sessions');
  for (const k of KEYS) expect(fieldsOf(gets()[0])).not.toContain(k);
  await enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'create', payload: { ...SESSION, repeatOf: SOURCE } });
  await enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'update', payload: { notes: 'again', repeatOf: null } });
  await flush(db, server.api);
  expect(pushes().length).toBeGreaterThan(0);
  for (const r of pushes()) for (const k of KEYS) expect(r.body?.data).not.toHaveProperty(k);
  expect(local()?.notes).toBe('again');
  // The local column holds what was written (the update's null cleared it here)
  expect(local()?.repeatOf).toBeNull();
});

it('without the flag: a repeat create keeps repeatOf on the phone while the body goes without it', async () => {
  await enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'create', payload: { ...SESSION, repeatOf: SOURCE } });
  await flush(db, server.api);
  expect(pushes()).toHaveLength(1);
  expect(pushes()[0].body?.data).not.toHaveProperty('repeatOf');
  expect(local()?.repeatOf).toBe(SOURCE);
  expect(local()?.documentId).toBeTruthy();
});

it('with the flag: asked for and sent; a pull without the keys keeps the local values', async () => {
  useAppConfig.setState({ gymRepeats: true });
  expect(requestFields('workout_sessions')).toEqual(expect.arrayContaining([...KEYS]));
  await pull(db, server.api, 'workout_sessions');
  for (const k of KEYS) expect(fieldsOf(gets()[0])).toContain(k);
  await enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'create', payload: { ...SESSION, repeatOf: SOURCE } });
  await flush(db, server.api);
  expect(pushes()[0].body?.data).toMatchObject({ repeatOf: SOURCE });
  // An older server that answers without the keys: the mark here stays
  useAppConfig.setState({ gymRepeats: false });
  const row = server.rows('workout-sessions').find((r) => r.clientId === CID)!;
  for (const k of KEYS) delete (row as Record<string, unknown>)[k];
  server.edit('workout-sessions', row.documentId as string, { notes: 'touched' });
  await pull(db, server.api, 'workout_sessions');
  expect(local()?.notes).toBe('touched');
  expect(local()?.repeatOf).toBe(SOURCE);
});

it('with the flag: a pulled session from another device brings its repeat and routine fields', async () => {
  useAppConfig.setState({ gymRepeats: true });
  server.seed('workout-sessions', { clientId: CID, ...SESSION, repeatOf: SOURCE, routineId: null, routineName: null });
  server.seed('workout-sessions', { clientId: ROUTINE.replace('c', 'b'), ...SESSION, routineId: ROUTINE, routineName: 'Legs' });
  await pull(db, server.api, 'workout_sessions');
  expect(local()).toMatchObject({ repeatOf: SOURCE, routineId: null, routineName: null });
  const routine = db.select().from(workoutSessions).where(eq(workoutSessions.routineId, ROUTINE)).get();
  expect(routine).toMatchObject({ repeatOf: null, routineName: 'Legs' });
});

it('a create with both repeatOf and routineId is refused at enqueue (gym-repeats.md §1), as with a repeat of itself', async () => {
  await expect(
    enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'create', payload: { ...SESSION, repeatOf: SOURCE, routineId: ROUTINE, routineName: 'Legs' } }),
  ).rejects.toThrow();
  await expect(enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'create', payload: { ...SESSION, repeatOf: CID } })).rejects.toThrow();
  await expect(enqueue(db, { entity: 'workout_sessions', clientId: CID, op: 'create', payload: { ...SESSION, routineId: ROUTINE } })).rejects.toThrow();
  expect(local()).toBeUndefined();
});
