/**
 * Importing other apps' workouts from Health Connect (docs/contracts/activity.md §3 and §4).
 *
 * Off until the user turns it on (Settings › Health Connect › Workouts from other apps), which is
 * where READ_EXERCISE is asked for (and READ_HEALTH_DATA_HISTORY, only for "Include older
 * workouts"). Then, on each foreground (at most every 15 minutes) and right after it's turned on:
 * read the exercise sessions of the last 30 days (365 with history), plan them (importPlan.ts) and
 * queue the creates, merges and tombstones through the outbox. Every Health Connect call fails soft;
 * health data is never logged.
 */
import { localDateOf } from '@nokaru/shared';
import { isNull } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import { AppState } from 'react-native';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import { exerciseSessions, grantedImportReads, type HcExercise } from '@/features/health/hc';
import { workoutSessions } from '@/features/gym/schema';
import { readEnrichment } from './enrichment';
import { activityTypeOf, importMovingSeconds, importPauses, planImport, windowOfRecord } from './importPlan';
import { activitySessions } from './schema';

export const IMPORT_ON_KEY = 'activity.importOn';
export const IMPORT_HISTORY_KEY = 'activity.importHistory';
export const IMPORT_AT_KEY = 'activity.importAt';
export const IMPORT_EVERY_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
/** How far back an import reads: Health Connect's own limit without the history permission. */
export const RECENT_DAYS = 30;
/** With the history permission and "Include older workouts". */
export const HISTORY_DAYS = 365;

const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

export const importOn = () => Storage.getItemSync(IMPORT_ON_KEY) === '1';
export const importHistoryOn = () => Storage.getItemSync(IMPORT_HISTORY_KEY) === '1';
export function setImportOn(on: boolean): void {
  if (on) Storage.setItemSync(IMPORT_ON_KEY, '1');
  else Storage.removeItemSync(IMPORT_ON_KEY);
  Storage.removeItemSync(IMPORT_AT_KEY);
}
export function setImportHistory(on: boolean): void {
  if (on) Storage.setItemSync(IMPORT_HISTORY_KEY, '1');
  else Storage.removeItemSync(IMPORT_HISTORY_KEY);
  Storage.removeItemSync(IMPORT_AT_KEY);
}

export interface ImportResult {
  created: number;
  merged: number;
}

/**
 * One import pass. `force` skips the 15-minute throttle (the setting was just turned on).
 * Never throws.
 */
export async function runImport(db: Db, now: number, tz: string, opts: { force?: boolean } = {}): Promise<ImportResult> {
  const result: ImportResult = { created: 0, merged: 0 };
  try {
    if (!importOn()) return result;
    const last = Number(Storage.getItemSync(IMPORT_AT_KEY) ?? 0);
    if (!opts.force && Number.isFinite(last) && now >= last && now - last < IMPORT_EVERY_MS) return result;
    Storage.setItemSync(IMPORT_AT_KEY, String(now));

    const grants = await grantedImportReads();
    if (!grants.exercise) return result;
    const days = grants.history && importHistoryOn() ? HISTORY_DAYS : RECENT_DAYS;
    let records: HcExercise[];
    try {
      records = await exerciseSessions(new Date(now - days * DAY_MS).toISOString(), new Date(now).toISOString());
    } catch {
      return result; // a revoked permission or a quota: try again next time
    }
    records = records.filter((r) => r.origin.length <= 255 && PACKAGE.test(r.origin));
    if (records.length === 0) return result;

    const rows = db.select().from(activitySessions).all();
    const gym = db
      .select({ startedAt: workoutSessions.startedAt, endedAt: workoutSessions.endedAt })
      .from(workoutSessions)
      .where(isNull(workoutSessions.deletedAt))
      .all()
      .map((g) => ({ start: Date.parse(g.startedAt), end: g.endedAt ? Date.parse(g.endedAt) : now }))
      .filter((g) => Number.isFinite(g.start) && Number.isFinite(g.end) && g.end > g.start);

    const plan = planImport({ records, rows, gym, now, localDateOf: (ms) => localDateOf(new Date(ms), tz) });
    for (const a of plan) {
      const w = windowOfRecord(a.record);
      const enrichment = await readEnrichment(w.start, w.end, now);
      if (a.kind === 'create') {
        const pauses = importPauses(a.record);
        await enqueue(db, {
          entity: 'activity_sessions',
          clientId: newClientId(),
          op: 'create',
          payload: {
            localDate: a.localDate,
            type: activityTypeOf(a.record.exerciseType),
            startedAt: new Date(w.start).toISOString(),
            endedAt: new Date(w.end).toISOString(),
            movingSeconds: importMovingSeconds(a.record, pauses),
            pauses,
            distanceM: enrichment?.distanceM ?? null,
            // SEC-067: a Health Connect distance is always labelled as one (sent only while the server
            // announces gpsDistance: sync.ts FLAGGED_FIELDS)
            distanceSource: enrichment?.distanceM != null ? 'health_connect' : null,
            feel: null,
            notes: null,
            source: 'health_connect',
            hcRecordId: a.record.id,
            hcOrigin: a.record.origin,
            enrichment,
            timeZone: tz,
          },
        });
        result.created += 1;
      } else {
        // The import row goes first, so the server's one-live-row rule can't refuse the merge
        if (a.tombstone) await enqueue(db, { entity: 'activity_sessions', clientId: a.tombstone, op: 'delete' });
        await enqueue(db, {
          entity: 'activity_sessions',
          clientId: a.targetClientId,
          op: 'update',
          payload: { hcRecordId: a.record.id, hcOrigin: a.record.origin, ...(enrichment ? { enrichment } : {}) },
        });
        result.merged += 1;
      }
    }
    return result;
  } catch {
    return result;
  }
}

/** Imports now and on each foreground while the server has activities. Returns the stop. */
export function installWorkoutImports(db: Db, clock: () => number, tz: () => string, enabled: () => boolean): () => void {
  const run = () => {
    if (enabled()) void runImport(db, clock(), tz());
  };
  run();
  const sub = AppState.addEventListener('change', (s) => {
    if (s === 'active') run();
  });
  return () => sub.remove();
}
