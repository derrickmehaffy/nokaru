/**
 * Another account signing in on the same server (the account guard, no server switch): the
 * previous account's workouts, imported ones and the tombstones the import uses to never bring a
 * deleted record back all go, with the import setting (security, B2).
 */
import Storage from 'expo-sqlite/kv-store';

import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { createDb } from '@/data/db';
import { activitySessions } from '../schema';
import { importHistoryOn, importOn, setImportHistory, setImportOn } from '../import';
import { clearActivityAccountState } from '../accountState';
import { gpsPreferred, setGpsModule, setGpsPreferred } from '../gps/tracking';


const row = (clientId: string, extra: Partial<typeof activitySessions.$inferInsert> = {}) => ({
  clientId,
  documentId: `d-${clientId}`,
  updatedAt: '2026-12-01T18:00:00.000Z',
  localDate: '2026-12-01',
  type: 'run' as const,
  startedAt: '2026-12-01T17:00:00.000Z',
  endedAt: '2026-12-01T17:30:00.000Z',
  movingSeconds: 1800,
  pauses: [],
  source: 'health_connect' as const,
  hcRecordId: `hc-${clientId}`,
  hcOrigin: 'com.huami.watch.hmwatchmanager',
  ...extra,
});

afterEach(() => Storage.removeItemSync(USER_ID_KEY));

it('a different account on the same server: workouts, tombstones and the import setting are wiped', async () => {
  const db = createDb('memory');
  const guard = createAccountGuard(db);
  await expect(guard.check('user-a')).resolves.toEqual({ ok: true });
  db.insert(activitySessions)
    .values([row('live'), row('gone', { deletedAt: '2026-12-01T18:05:00.000Z' }), row('mine', { source: 'nokaru', hcRecordId: null, hcOrigin: null })])
    .run();
  setImportOn(true);
  setImportHistory(true);

  // user-a signs out (nothing pending), user-b signs in on the same server
  await expect(guard.check('user-b')).resolves.toEqual({ ok: true });
  expect(db.select().from(activitySessions).all()).toEqual([]);
  expect(importOn()).toBe(false);
  expect(importHistoryOn()).toBe(false);
});

it('an account wipe stops GPS and drops its saved total, and forgets the per-type GPS switches (Security §10)', () => {
  const stop = jest.fn();
  setGpsModule({ startWorkoutLocation: jest.fn(), stopWorkoutLocation: stop, workoutDistance: jest.fn(), locationPermission: () => 'precise', addListener: jest.fn() } as never);
  setGpsPreferred('run', true);
  clearActivityAccountState();
  expect(stop).toHaveBeenCalledWith(false); // false: the total file goes too
  expect(gpsPreferred('run')).toBe(false);
  setGpsModule(null);
});
