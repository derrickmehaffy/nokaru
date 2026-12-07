/**
 * Writes this device's gym sessions to Health Connect (docs/contracts/gym.md, "Health Connect:
 * Nokaru writes its gym sessions"). One pass looks only at the "mine to write" ids (store.ts):
 * - a session missing or tombstoned (`deletedAt`, local or pulled): its record is deleted, then
 *   the id is forgotten;
 * - in progress (`endedAt` null): nothing yet;
 * - an end that isn't after its start: skipped, and a record already written for it is deleted;
 * - otherwise, when its `updatedAt` moved since the last write: upserted with clientRecordVersion
 *   max(updatedAt ms, last written + 1), so Health Connect never ignores an edit.
 * Every session is one STRENGTH_TRAINING record with the session's own times and the fixed title,
 * a cardio-only session too (its cardio blocks are inside it, never written on their own: the
 * contract's one record per session, so Nokaru never writes two records of its own that overlap).
 *
 * A "mine" id never written (v 0) whose session started before the switch was last turned on
 * (`onSince`) is dropped unwritten; one already written keeps its upserts and its delete.
 * Runs only while the setting is on and WRITE_EXERCISE is held: offline too, as these are local
 * Health Connect calls. A failure (revoked, Health Connect gone) ends the pass quietly, logging
 * only the error's kind; the next pass retries. Single-flight: a call during a pass runs one more.
 */
import { eq } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { errorKind } from '@/features/meal/logSafe';
import { workoutSessions } from '@/features/gym/schema';
import { deleteGymRecords, hasExerciseWritePermission, writeGymRecord } from '../hc';
import { dropMine, readGymWriteState, setMineEntry } from './store';

let running: Promise<void> | null = null;
let again = false;

export function writeGymSessions(db: Db): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await pass(db);
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN);

async function pass(db: Db): Promise<void> {
  const { on, onSince, mine } = readGymWriteState();
  const ids = Object.keys(mine);
  if (!on || !onSince || ids.length === 0) return;
  const since = Date.parse(onSince);
  if (!(await hasExerciseWritePermission())) return;
  try {
    for (const id of ids) {
      const entry = readGymWriteState().mine[id];
      if (!entry) continue; // cleared meanwhile (sign-out)
      const row = db
        .select({ updatedAt: workoutSessions.updatedAt, deletedAt: workoutSessions.deletedAt, startedAt: workoutSessions.startedAt, endedAt: workoutSessions.endedAt })
        .from(workoutSessions)
        .where(eq(workoutSessions.clientId, id))
        .get();
      if (!row || row.deletedAt) {
        if (entry.v > 0) await deleteGymRecords([id]);
        dropMine(id);
        continue;
      }
      const start = ms(row.startedAt);
      // Never written and started before the switch was last turned on: dropped, never written. It
      // was marked while access was revoked (the switch still on until shown) or before an off and
      // on; the copy promises only sessions started after turning it on (QA 1 on #730).
      if (entry.v === 0 && !(start >= since)) {
        dropMine(id);
        continue;
      }
      if (row.endedAt == null || row.updatedAt === entry.src) continue;
      const end = ms(row.endedAt);
      if (!(Number.isFinite(start) && Number.isFinite(end) && end > start)) {
        if (entry.v > 0) await deleteGymRecords([id]);
        setMineEntry(id, { v: entry.v, src: row.updatedAt });
        continue;
      }
      const updated = ms(row.updatedAt);
      const version = Math.max(Number.isFinite(updated) ? updated : 0, entry.v + 1);
      await writeGymRecord({ clientId: id, startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString(), version });
      setMineEntry(id, { v: version, src: row.updatedAt });
    }
  } catch (e) {
    console.warn('health: gym session write stopped', errorKind(e));
  }
}

/**
 * Account delete (contract, privacy): deletes every record this device wrote, best effort, BEFORE
 * clearAccountDeviceState() empties the "mine to write" list (settings/deleteAccount.ts). Whether
 * or not the setting is still on: they're this account's records. Never throws.
 */
export async function deleteWrittenGymRecords(): Promise<void> {
  const written = Object.entries(readGymWriteState().mine)
    .filter(([, e]) => e.v > 0)
    .map(([id]) => id);
  if (written.length === 0) return;
  try {
    await deleteGymRecords(written);
  } catch (e) {
    console.warn('health: could not delete the gym session records', errorKind(e));
  }
}

/** Tests: forget a pass in flight. */
export function resetGymWriterForTests(): void {
  running = null;
  again = false;
}
