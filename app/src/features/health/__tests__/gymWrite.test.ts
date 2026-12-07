/**
 * Gym sessions written to Health Connect (docs/contracts/gym.md, "Health Connect: Nokaru writes its
 * gym sessions", #168), against a fake client: what's written, when, the version rule, deletes,
 * "mine to write", the clears and a revoked permission. Synthetic figures only.
 */
import { renderHook, act } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { AppState } from 'react-native';

import * as sync from '@/data/sync';
import { eq } from 'drizzle-orm';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { saveSession, type SessionDraftInput } from '@/features/gym/data';
import { workoutSessions } from '@/features/gym/schema';
import { clearAccountDeviceState } from '@/auth/accountDeviceState';
import { setHcForTests, type GymRecordWrite } from '../hc';
import { clearHealthConnection } from '../healthState';
import { GYM_WRITE_KEY, MINE_CAP, markMineToWrite, readGymWriteState, resetGymWriteForTests, setGymWriteOn } from '../gymWrite/store';
import { deleteWrittenGymRecords, resetGymWriterForTests, writeGymSessions } from '../gymWrite/writer';
import { useGymWriter } from '../gymWrite/useGymWriter';

const NOW = Date.parse('2026-12-07T19:00:00.000Z');
const UUID = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let db: Db;
let writes: GymRecordWrite[];
let deletes: string[][];
let granted: boolean;
let failWith: Error | null;

function draft(n: number, over: Partial<SessionDraftInput> = {}): SessionDraftInput {
  return {
    clientId: UUID(n),
    localDate: '2026-12-07',
    startedAt: '2026-12-07T17:00:00.000-06:00',
    endedAt: '2026-12-07T17:45:00.000-06:00',
    sequenceNo: n,
    sets: [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 50, unit: 'kg', reps: 8, done: true }],
    cardio: [],
    notes: 'felt strong, private note',
    ...over,
  };
}

const row = (id: string) => db.select().from(workoutSessions).where(eq(workoutSessions.clientId, id)).get()!;
const patch = (id: string, p: Partial<typeof workoutSessions.$inferInsert>) => db.update(workoutSessions).set(p).where(eq(workoutSessions.clientId, id)).run();

beforeEach(() => {
  setClock(() => NOW);
  db = createDb('memory');
  Storage.removeItemSync(GYM_WRITE_KEY);
  resetGymWriteForTests();
  resetGymWriterForTests();
  writes = [];
  deletes = [];
  granted = true;
  failWith = null;
  setHcForTests({
    hcStatus: async () => 'available',
    hasExerciseWritePermission: async () => granted,
    writeGymRecord: async (w) => {
      if (failWith) throw failWith;
      writes.push(w);
    },
    deleteGymRecords: async (ids) => {
      if (failWith) throw failWith;
      deletes.push([...ids]);
    },
  });
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
  jest.restoreAllMocks();
});

describe('what is written', () => {
  it('finish → one strength-training record with the session own times and its clientId, nothing else', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    expect(writes).toEqual([
      { clientId: UUID(1), startTime: '2026-12-07T23:00:00.000Z', endTime: '2026-12-07T23:45:00.000Z', version: Date.parse(row(UUID(1)).updatedAt) },
    ]);
    expect(readGymWriteState().mine[UUID(1)]).toEqual({ v: writes[0]!.version, src: row(UUID(1)).updatedAt });
  });

  it('the adapter sends exercise type strength training, the fixed title and the metadata; no notes, offsets or other fields', async () => {
    setHcForTests(null);
    jest.resetModules();
    const lib = { insertRecords: jest.fn(async () => ['x']), deleteRecordsByUuids: jest.fn(async () => undefined), getSdkStatus: jest.fn(async () => 3), initialize: jest.fn(async () => true), SdkAvailabilityStatus: { SDK_UNAVAILABLE: 1, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2, SDK_AVAILABLE: 3 } };
    jest.doMock('react-native-health-connect', () => lib);
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh hc.ts over the mocked library
    const hc = require('../hc') as typeof import('../hc');
    await hc.writeGymRecord({ clientId: UUID(9), startTime: '2026-12-07T23:00:00.000Z', endTime: '2026-12-07T23:45:00.000Z', version: 1765148400000 });
    expect(lib.insertRecords).toHaveBeenCalledWith([
      {
        recordType: 'ExerciseSession',
        exerciseType: 70,
        title: 'Strength training',
        startTime: '2026-12-07T23:00:00.000Z',
        endTime: '2026-12-07T23:45:00.000Z',
        metadata: { clientRecordId: UUID(9), clientRecordVersion: 1765148400000, recordingMethod: 1, device: { type: 2 } },
      },
    ]);
    await hc.deleteGymRecords([UUID(9)]);
    expect(lib.deleteRecordsByUuids).toHaveBeenCalledWith('ExerciseSession', [], [UUID(9)]);
    jest.dontMock('react-native-health-connect');
  });

  it('a cardio-only session (no sets) is one strength-training record too, never a record per block', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(2, { sets: [], cardio: [{ kind: 'warmup', minutes: 10 }, { kind: 'finisher', minutes: 5 }] }));
    await writeGymSessions(db);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ clientId: UUID(2), startTime: '2026-12-07T23:00:00.000Z', endTime: '2026-12-07T23:45:00.000Z' });
  });

  it('written offline: no server or sync is needed, only the local row', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(3));
    expect(row(UUID(3)).documentId).toBeNull();
    await writeGymSessions(db);
    expect(writes.map((w) => w.clientId)).toEqual([UUID(3)]);
  });
});

describe('when', () => {
  it('nothing is written with the setting off, and turning it on later writes no history', async () => {
    saveSession(db, draft(1));
    await writeGymSessions(db);
    setGymWriteOn(true);
    await writeGymSessions(db);
    expect(writes).toEqual([]);
    expect(readGymWriteState().mine).toEqual({});
  });

  it('a session started before the setting was turned on is never written, even if it ends after (Security on #730)', async () => {
    // Turned on at 19:00Z; this session started at 18:30Z and is saved (created) at finish, after
    setGymWriteOn(true, '2026-12-07T19:00:00.000Z');
    saveSession(db, draft(1, { startedAt: '2026-12-07T18:30:00.000Z', endedAt: '2026-12-07T19:20:00.000Z' }));
    // One started exactly when it was turned on counts
    saveSession(db, draft(2, { startedAt: '2026-12-07T19:00:00.000Z', endedAt: '2026-12-07T19:40:00.000Z' }));
    await writeGymSessions(db);
    expect(writes.map((w) => w.clientId)).toEqual([UUID(2)]);
    expect(Object.keys(readGymWriteState().mine)).toEqual([UUID(2)]);
  });

  it('turning it off and on again moves onSince: a session started while it was off is not written', async () => {
    setGymWriteOn(true, '2026-12-07T10:00:00.000Z');
    setGymWriteOn(false);
    expect(readGymWriteState().onSince).toBeNull();
    setGymWriteOn(true, '2026-12-07T19:00:00.000Z');
    saveSession(db, draft(1, { startedAt: '2026-12-07T12:00:00.000Z', endedAt: '2026-12-07T12:40:00.000Z' }));
    await writeGymSessions(db);
    expect(writes).toEqual([]);
  });

  it('revoked, a session finished, then turned on again: that session is never written (QA 1 on #730)', async () => {
    // On at 10:00; access revoked in Health Connect, but the switch is still on until it's shown
    setGymWriteOn(true, '2026-12-07T10:00:00.000Z');
    granted = false;
    saveSession(db, draft(1, { startedAt: '2026-12-07T10:20:00.000Z', endedAt: '2026-12-07T10:54:00.000Z' }));
    await writeGymSessions(db);
    expect(writes).toEqual([]);
    expect(Object.keys(readGymWriteState().mine)).toEqual([UUID(1)]); // marked, v 0
    // The switch shows it as off, then the user turns it on again at 10:57 and allows
    setGymWriteOn(false);
    setGymWriteOn(true, '2026-12-07T10:57:00.000Z');
    granted = true;
    await writeGymSessions(db);
    expect(writes).toEqual([]);
    expect(readGymWriteState().mine).toEqual({}); // dropped, never written
    // A session started after re-enabling is written
    saveSession(db, draft(2, { startedAt: '2026-12-07T11:00:00.000Z', endedAt: '2026-12-07T11:40:00.000Z' }));
    await writeGymSessions(db);
    expect(writes.map((w) => w.clientId)).toEqual([UUID(2)]);
  });

  it('off then on keeps the upserts and delete of a session already written before', async () => {
    setGymWriteOn(true, '2026-12-07T10:00:00.000Z');
    saveSession(db, draft(1, { startedAt: '2026-12-07T10:20:00.000Z', endedAt: '2026-12-07T10:54:00.000Z' }));
    await writeGymSessions(db);
    expect(writes).toHaveLength(1);
    setGymWriteOn(false);
    setGymWriteOn(true, '2026-12-07T12:00:00.000Z');
    patch(UUID(1), { endedAt: '2026-12-07T11:00:00.000Z', updatedAt: '2026-12-07T20:00:00.000Z' });
    await writeGymSessions(db);
    expect(writes.map((w) => w.endTime)).toEqual(['2026-12-07T10:54:00.000Z', '2026-12-07T11:00:00.000Z']);
    patch(UUID(1), { deletedAt: '2026-12-07T21:00:00.000Z', updatedAt: '2026-12-07T21:00:00.000Z' });
    await writeGymSessions(db);
    expect(deletes).toEqual([[UUID(1)]]);
  });

  it('a stored off with an onSince left over writes and deletes nothing (#730 follow-up)', async () => {
    setGymWriteOn(true, '2026-12-07T10:00:00.000Z');
    saveSession(db, draft(1, { startedAt: '2026-12-07T10:20:00.000Z', endedAt: '2026-12-07T10:54:00.000Z' }));
    await writeGymSessions(db);
    expect(writes).toHaveLength(1);
    saveSession(db, draft(2, { startedAt: '2026-12-07T10:30:00.000Z', endedAt: '2026-12-07T11:00:00.000Z' }));
    // The switch was turned off, but the stored value kept its onSince (damaged or older kv)
    const kept = readGymWriteState();
    Storage.setItemSync(GYM_WRITE_KEY, JSON.stringify({ on: false, onSince: '2026-12-07T10:00:00.000Z', mine: kept.mine }));
    resetGymWriteForTests();
    resetGymWriterForTests();
    patch(UUID(1), { deletedAt: '2026-12-07T21:00:00.000Z', updatedAt: '2026-12-07T21:00:00.000Z' });
    await writeGymSessions(db);
    expect(writes).toHaveLength(1);
    expect(deletes).toEqual([]);
  });

  it('a pulled session this device did not create is never written', async () => {
    setGymWriteOn(true);
    db.insert(workoutSessions)
      .values({ clientId: UUID(7), documentId: 'ws7', updatedAt: '2026-12-07T18:00:00.000Z', deletedAt: null, localDate: '2026-12-07', startedAt: '2026-12-07T17:00:00.000Z', endedAt: '2026-12-07T17:40:00.000Z', sequenceNo: 7, planWeek: 1, sets: [], cardio: [], notes: null })
      .run();
    await writeGymSessions(db);
    expect(writes).toEqual([]);
    expect(deletes).toEqual([]);
  });

  it('an in-progress session (endedAt null) is not written until it ends', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    patch(UUID(1), { endedAt: null, updatedAt: '2026-12-07T19:01:00.000Z' });
    await writeGymSessions(db);
    expect(writes).toEqual([]);
    patch(UUID(1), { endedAt: '2026-12-07T23:50:00.000Z', updatedAt: '2026-12-07T19:02:00.000Z' });
    await writeGymSessions(db);
    expect(writes.map((w) => w.endTime)).toEqual(['2026-12-07T23:50:00.000Z']);
  });

  it('an end not after its start is skipped, and a record already written for it is deleted', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    expect(writes).toHaveLength(1);
    patch(UUID(1), { endedAt: '2026-12-07T23:00:00.000Z', updatedAt: '2026-12-07T19:05:00.000Z' }); // end == start
    await writeGymSessions(db);
    expect(writes).toHaveLength(1);
    expect(deletes).toEqual([[UUID(1)]]);
    // Fixed later: written again, above every earlier version
    const before = readGymWriteState().mine[UUID(1)]!.v;
    patch(UUID(1), { endedAt: '2026-12-07T23:30:00.000Z', updatedAt: '2026-12-07T19:06:00.000Z' });
    await writeGymSessions(db);
    expect(writes).toHaveLength(2);
    expect(writes[1]!.version).toBeGreaterThan(before);
  });

  it('an invalid session never written is skipped without a delete', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    patch(UUID(1), { endedAt: '2026-12-07T22:00:00.000Z' }); // before its start
    await writeGymSessions(db);
    expect(writes).toEqual([]);
    expect(deletes).toEqual([]);
  });

  it('nothing moved → nothing written again', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    await writeGymSessions(db);
    expect(writes).toHaveLength(1);
  });
});

describe('the version', () => {
  it('an edit (updatedAt moved) upserts the same clientRecordId with a higher version', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    const created = Date.parse(row(UUID(1)).updatedAt);
    await writeGymSessions(db);
    patch(UUID(1), { endedAt: '2026-12-07T23:55:00.000Z', updatedAt: '2026-12-07T20:00:00.000Z' });
    await writeGymSessions(db);
    expect(writes.map((w) => [w.clientId, w.version, w.endTime])).toEqual([
      [UUID(1), created, '2026-12-07T23:45:00.000Z'],
      [UUID(1), Date.parse('2026-12-07T20:00:00.000Z'), '2026-12-07T23:55:00.000Z'],
    ]);
    expect(writes[1]!.version).toBeGreaterThan(writes[0]!.version);
  });

  it('an updatedAt that goes back (a fast clock, then the server) still writes last + 1', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    patch(UUID(1), { updatedAt: '2026-12-09T00:00:00.000Z' }); // the phone's clock ran ahead
    await writeGymSessions(db);
    const first = writes[0]!.version;
    patch(UUID(1), { updatedAt: '2026-12-07T19:30:00.000Z' }); // the server's, earlier
    await writeGymSessions(db);
    expect(writes[1]!.version).toBe(first + 1);
  });
});

describe('deletes', () => {
  it('a tombstone (local or pulled) deletes the record by clientRecordId, then forgets the id', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    patch(UUID(1), { deletedAt: '2026-12-07T21:00:00.000Z', updatedAt: '2026-12-07T21:00:00.000Z' });
    await writeGymSessions(db);
    expect(deletes).toEqual([[UUID(1)]]);
    expect(readGymWriteState().mine).toEqual({});
    await writeGymSessions(db);
    expect(deletes).toHaveLength(1);
  });

  it('a row gone from the table is a delete too', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    db.delete(workoutSessions).where(eq(workoutSessions.clientId, UUID(1))).run();
    await writeGymSessions(db);
    expect(deletes).toEqual([[UUID(1)]]);
  });

  it('a tombstone for a session never written forgets the id without a call', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    patch(UUID(1), { deletedAt: '2026-12-07T21:00:00.000Z' });
    await writeGymSessions(db);
    expect(deletes).toEqual([]);
    expect(readGymWriteState().mine).toEqual({});
  });

  it('turning the setting off stops writing and deletes nothing', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    setGymWriteOn(false);
    patch(UUID(1), { deletedAt: '2026-12-07T21:00:00.000Z', updatedAt: '2026-12-07T21:00:00.000Z' });
    saveSession(db, draft(2));
    await writeGymSessions(db);
    expect(writes).toHaveLength(1);
    expect(deletes).toEqual([]);
    expect(Object.keys(readGymWriteState().mine)).toEqual([UUID(1)]); // kept: on again, the delete goes out
  });
});

describe('revoked or failing', () => {
  it('without WRITE_EXERCISE nothing is called and nothing throws', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    granted = false;
    await expect(writeGymSessions(db)).resolves.toBeUndefined();
    expect(writes).toEqual([]);
  });

  it('a SecurityException ends the pass quietly, logging only the kind; the next pass retries', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    setGymWriteOn(true);
    saveSession(db, draft(1));
    const e = new Error(`not allowed for ${UUID(1)} at 2026-12-07T23:00`);
    e.name = 'SecurityException';
    failWith = e;
    await expect(writeGymSessions(db)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('health: gym session write stopped', 'SecurityException');
    expect(JSON.stringify(warn.mock.calls)).not.toContain(UUID(1));
    expect(readGymWriteState().mine[UUID(1)]).toEqual({ v: 0, src: null });
    failWith = null;
    await writeGymSessions(db);
    expect(writes).toHaveLength(1);
  });
});

describe('the bookkeeping', () => {
  it('is kept in kv, never with the session times or notes', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    const raw = Storage.getItemSync(GYM_WRITE_KEY)!;
    expect(raw).not.toContain('private note');
    expect(raw).not.toContain('23:00');
    resetGymWriteForTests();
    expect(readGymWriteState()).toEqual({ on: true, onSince: new Date(NOW).toISOString(), mine: { [UUID(1)]: { v: writes[0]!.version, src: row(UUID(1)).updatedAt } } });
  });

  it('a damaged kv value loads as off and empty', () => {
    Storage.setItemSync(GYM_WRITE_KEY, JSON.stringify({ on: 'yes', mine: { 'bad id!': { v: 1 }, [UUID(1)]: { v: -1 }, [UUID(2)]: { v: 3, src: 4 } } }));
    resetGymWriteForTests();
    expect(readGymWriteState()).toEqual({ on: false, onSince: null, mine: { [UUID(2)]: { v: 3, src: null } } });
    // Off with an onSince left in a damaged value: onSince loads as null, so nothing is written or
    // deleted while the switch is off (kills the "drop !on" mutant of the writer, QA 1 on #730)
    Storage.setItemSync(GYM_WRITE_KEY, JSON.stringify({ on: false, onSince: '2026-12-07T10:00:00.000Z', mine: {} }));
    resetGymWriteForTests();
    expect(readGymWriteState()).toEqual({ on: false, onSince: null, mine: {} });
    // On without a valid onSince loads as off: nothing could be marked safely
    Storage.setItemSync(GYM_WRITE_KEY, JSON.stringify({ on: true, onSince: 'soon', mine: {} }));
    resetGymWriteForTests();
    expect(readGymWriteState().on).toBe(false);
  });

  it('keeps at most MINE_CAP ids, the newest', () => {
    setGymWriteOn(true);
    for (let i = 1; i <= MINE_CAP + 2; i++) markMineToWrite(UUID(i), '2099-01-01T00:00:00.000Z');
    const ids = Object.keys(readGymWriteState().mine);
    expect(ids).toHaveLength(MINE_CAP);
    expect(ids[0]).toBe(UUID(3));
    expect(ids.at(-1)).toBe(UUID(MINE_CAP + 2));
  });

  it('clearAccountDeviceState() empties it (every account wipe)', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    clearAccountDeviceState();
    expect(readGymWriteState()).toEqual({ on: false, onSince: null, mine: {} });
    expect(Storage.getItemSync(GYM_WRITE_KEY)).toBeNull();
  });

  it('the sign-out hook (clearHealthConnection, auth/client.ts signOut) empties it too', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    clearHealthConnection();
    expect(readGymWriteState()).toEqual({ on: false, onSince: null, mine: {} });
    // A second account's pass never touches the first account's record
    await writeGymSessions(db);
    patch(UUID(1), { deletedAt: '2026-12-07T21:00:00.000Z' });
    await writeGymSessions(db);
    expect(writes).toEqual([]);
    expect(deletes).toEqual([]);
  });

  it('a pass in flight during sign-out never re-adds its id after the clear (QA 1\'s M9 on #730)', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    let release!: () => void;
    setHcForTests({
      hcStatus: async () => 'available',
      hasExerciseWritePermission: async () => true,
      writeGymRecord: (w) =>
        new Promise<void>((resolve) => {
          writes.push(w);
          release = resolve;
        }),
    });
    const pass = writeGymSessions(db);
    await new Promise((r) => setTimeout(r, 0));
    expect(writes).toHaveLength(1); // the write is in flight
    clearHealthConnection(); // sign-out
    release();
    await pass;
    expect(readGymWriteState()).toEqual({ on: false, onSince: null, mine: {} });
    expect(Storage.getItemSync(GYM_WRITE_KEY)).toBeNull();
  });

  it('account delete: deleteWrittenGymRecords deletes only the written ids, whether or not the setting is on', async () => {
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    saveSession(db, draft(2)); // marked, not written yet
    setGymWriteOn(false);
    await deleteWrittenGymRecords();
    expect(deletes).toEqual([[UUID(1)]]);
  });

  it('account delete never throws when Health Connect refuses', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    setGymWriteOn(true);
    saveSession(db, draft(1));
    await writeGymSessions(db);
    failWith = new Error('x');
    await expect(deleteWrittenGymRecords()).resolves.toBeUndefined();
  });
});

describe('when the writer runs (useGymWriter, mounted with the sync triggers)', () => {
  it('after a save here, after a workout_sessions pull, when turned on and on foreground', async () => {
    let pulled: ((e: string) => void) | null = null;
    jest.spyOn(sync, 'onPulled').mockImplementation(((fn: (e: string) => void) => {
      pulled = fn;
      return () => undefined;
    }) as never);
    const fg: ((s: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_e: string, fn: (s: string) => void) => {
      fg.push(fn);
      return { remove: () => undefined };
    }) as never);
    const settle = () => act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await renderHook(() => useGymWriter(db));
    await settle();

    // Saved with the setting on: written with no other nudge (onSessionsChanged)
    setGymWriteOn(true);
    await settle();
    saveSession(db, draft(1));
    await settle();
    expect(writes.map((w) => w.clientId)).toEqual([UUID(1)]);

    // A pulled tombstone: deleted after the pull
    patch(UUID(1), { deletedAt: '2026-12-07T21:00:00.000Z', updatedAt: '2026-12-07T21:00:00.000Z' });
    pulled!('meal_entries');
    await settle();
    expect(deletes).toEqual([]);
    pulled!('workout_sessions');
    await settle();
    expect(deletes).toEqual([[UUID(1)]]);

    // Revoked, then granted again: the foreground pass catches up
    granted = false;
    saveSession(db, draft(2));
    await settle();
    expect(writes).toHaveLength(1);
    granted = true;
    fg.forEach((l) => l('active'));
    await settle();
    expect(writes.map((w) => w.clientId)).toEqual([UUID(1), UUID(2)]);

    // Turned off then on again: the switch alone runs a pass
    setGymWriteOn(false);
    patch(UUID(2), { updatedAt: '2026-12-07T22:00:00.000Z' });
    setGymWriteOn(true);
    await settle();
    expect(writes).toHaveLength(3);
  });
});
