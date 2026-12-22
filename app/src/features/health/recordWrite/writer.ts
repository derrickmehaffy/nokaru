/**
 * Writes this device's weigh-ins and drinks to Health Connect (#957), as the gym writer writes
 * sessions (gymWrite/writer.ts). One pass per type looks only at its "mine to write" ids (store.ts):
 * - a row missing or tombstoned (`deletedAt`, local or pulled): its record is deleted, then the id
 *   is forgotten;
 * - otherwise, when its `updatedAt` moved since the last write: upserted with clientRecordVersion
 *   max(updatedAt ms, last written + 1), so Health Connect never ignores an edit.
 * A weigh-in from Health Connect is never written (the caller never marks one; checked here too),
 * so a scale's reading can't go back in. Runs only while the switch is on and the write permission
 * is held: offline too, as these are local Health Connect calls. A failure ends the pass quietly,
 * logging only the error's kind; the next pass retries. Single-flight per type.
 */
import { eq } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { weightEntries } from '@/data/schema';
import { errorKind } from '@/features/meal/logSafe';
import { waterEntries } from '@/features/water/schema';
import {
  deleteOwnRecords,
  hasHydrationWritePermission,
  hasWeightWritePermission,
  writeHydrationRecord,
  writeWeightRecord,
} from '../hc';
import { waterWrite, weightWrite, type RecordWriteStore } from './store';

interface Row {
  updatedAt: string;
  deletedAt: string | null;
  /** The record's instant. */
  at: string;
  value: number;
  /** False for a row that must never be written (a Health Connect import). */
  writable: boolean;
}

interface Kind {
  name: string;
  type: 'Weight' | 'Hydration';
  store: RecordWriteStore;
  hasPermission: () => Promise<boolean>;
  row: (db: Db, id: string) => Row | null;
  write: (w: { clientId: string; time: string; value: number; version: number }) => Promise<void>;
}

const WEIGHT: Kind = {
  name: 'weigh-in',
  type: 'Weight',
  store: weightWrite,
  hasPermission: hasWeightWritePermission,
  row: (db, id) => {
    const r = db
      .select({ updatedAt: weightEntries.updatedAt, deletedAt: weightEntries.deletedAt, measuredAt: weightEntries.measuredAt, weightKg: weightEntries.weightKg, source: weightEntries.source })
      .from(weightEntries)
      .where(eq(weightEntries.clientId, id))
      .get();
    return r ? { updatedAt: r.updatedAt, deletedAt: r.deletedAt, at: r.measuredAt, value: r.weightKg, writable: r.source !== 'health_connect' } : null;
  },
  write: (w) => writeWeightRecord({ clientId: w.clientId, time: w.time, kg: w.value, version: w.version }),
};

const WATER: Kind = {
  name: 'drink',
  type: 'Hydration',
  store: waterWrite,
  hasPermission: hasHydrationWritePermission,
  row: (db, id) => {
    const r = db
      .select({ updatedAt: waterEntries.updatedAt, deletedAt: waterEntries.deletedAt, loggedAt: waterEntries.loggedAt, amountMl: waterEntries.amountMl })
      .from(waterEntries)
      .where(eq(waterEntries.clientId, id))
      .get();
    return r ? { updatedAt: r.updatedAt, deletedAt: r.deletedAt, at: r.loggedAt, value: r.amountMl, writable: true } : null;
  },
  write: (w) => writeHydrationRecord({ clientId: w.clientId, time: w.time, ml: w.value, version: w.version }),
};

const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN);

async function pass(db: Db, k: Kind): Promise<void> {
  const { on, onSince, mine } = k.store.read();
  const ids = Object.keys(mine);
  if (!on || !onSince || ids.length === 0) return;
  if (!(await k.hasPermission())) return;
  try {
    for (const id of ids) {
      const entry = k.store.read().mine[id];
      if (!entry) continue; // cleared meanwhile (sign-out)
      const row = k.row(db, id);
      if (!row || row.deletedAt || !row.writable) {
        if (entry.v > 0) await deleteOwnRecords(k.type, [id]);
        k.store.drop(id);
        continue;
      }
      if (row.updatedAt === entry.src) continue;
      const at = ms(row.at);
      if (!Number.isFinite(at) || !(row.value > 0)) {
        k.store.setEntry(id, { v: entry.v, src: row.updatedAt });
        continue;
      }
      const updated = ms(row.updatedAt);
      const version = Math.max(Number.isFinite(updated) ? updated : 0, entry.v + 1);
      await k.write({ clientId: id, time: new Date(at).toISOString(), value: row.value, version });
      k.store.setEntry(id, { v: version, src: row.updatedAt });
    }
  } catch (e) {
    console.warn(`health: ${k.name} write stopped`, errorKind(e));
  }
}

function singleFlight(k: Kind) {
  let running: Promise<void> | null = null;
  let again = false;
  const run = (db: Db): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await pass(db, k);
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  };
  const reset = () => {
    running = null;
    again = false;
  };
  return { run, reset };
}

const weightRunner = singleFlight(WEIGHT);
const waterRunner = singleFlight(WATER);

export const writeWeighIns = (db: Db): Promise<void> => weightRunner.run(db);
export const writeDrinks = (db: Db): Promise<void> => waterRunner.run(db);

/**
 * Account delete: deletes every weigh-in and drink record this device wrote, best effort, before the
 * bookkeeping is cleared (as deleteWrittenGymRecords). Never throws.
 */
export async function deleteWrittenWeightAndWater(): Promise<void> {
  for (const k of [WEIGHT, WATER]) {
    const written = Object.entries(k.store.read().mine)
      .filter(([, e]) => e.v > 0)
      .map(([id]) => id);
    if (written.length === 0) continue;
    try {
      await deleteOwnRecords(k.type, written);
    } catch (e) {
      console.warn(`health: could not delete the ${k.name} records`, errorKind(e));
    }
  }
}

/** Tests: forget passes in flight. */
export function resetRecordWritersForTests(): void {
  weightRunner.reset();
  waterRunner.reset();
}
