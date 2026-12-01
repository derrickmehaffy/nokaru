/**
 * When a gym session's heart rate is read (heartRate.ts): the band's app writes to Health Connect
 * only after the band syncs, so a session is read again until something comes back.
 *  - On each foreground (at most every 10 minutes): finished sessions from the last 48 hours that
 *    have no numbers yet.
 *  - When a session's review opens: that session, at once, up to 30 days back (Health Connect's
 *    own reach without the history permission).
 * A read that finds anything goes out as one update: the session's `enrichment` plus the heart-rate
 * patch (`setHeartRates`, `cardioEnrichment`), never `sets` or `cardio` themselves. An empty read
 * writes nothing. Never throws.
 */
import { and, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import { AppState } from 'react-native';

import type { Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { serverHasGymHrPatch } from '@/features/appConfig/appConfig';
import { gymNumbersFound, hasNumbers, readGymNumbers } from './heartRate';
import { workoutSessions } from './schema';

export const GYM_HR_WINDOW_MS = 48 * 3_600_000;
export const GYM_HR_REVIEW_WINDOW_MS = 30 * 86_400_000;
export const GYM_HR_EVERY_MS = 10 * 60_000;
export const GYM_HR_AT_KEY = 'gym.hrReadAt';

/** Reads the sessions still waiting for numbers (or just `clientId`). Returns how many it updated. */
export async function rereadGymNumbers(db: Db, now: number, opts: { clientId?: string } = {}): Promise<number> {
  try {
    if (!opts.clientId) {
      const last = Number(Storage.getItemSync(GYM_HR_AT_KEY) ?? 0);
      if (Number.isFinite(last) && now >= last && now - last < GYM_HR_EVERY_MS) return 0;
      Storage.setItemSync(GYM_HR_AT_KEY, String(now));
    }
    const since = new Date(now - (opts.clientId ? GYM_HR_REVIEW_WINDOW_MS : GYM_HR_WINDOW_MS)).toISOString();
    const rows = db
      .select()
      .from(workoutSessions)
      .where(
        and(
          isNull(workoutSessions.deletedAt),
          isNotNull(workoutSessions.endedAt),
          gte(workoutSessions.endedAt, since),
          ...(opts.clientId ? [eq(workoutSessions.clientId, opts.clientId)] : []),
        ),
      )
      .all()
      .filter((r) => !hasNumbers(r.enrichment));
    let updated = 0;
    for (const r of rows) {
      const n = await readGymNumbers({ startedAt: r.startedAt, endedAt: r.endedAt!, sets: r.sets, cardio: r.cardio }, now);
      if (n == null) return updated; // no workout read granted
      if (!gymNumbersFound(n)) continue; // the band hasn't synced yet
      if (serverHasGymHrPatch()) {
        // Only the numbers go to the server, applied onto its own stored sets and blocks (activity.md
        // §2), so an edit made on another phone meanwhile is never overwritten by this phone's copy.
        // The local copy gets them at once for the review; the server's answer then replaces it.
        db.update(workoutSessions).set({ sets: n.sets, cardio: n.cardio }).where(eq(workoutSessions.clientId, r.clientId)).run();
        await enqueue(db, {
          entity: 'workout_sessions',
          clientId: r.clientId,
          op: 'update',
          payload: {
            enrichment: n.enrichment,
            ...(n.setHeartRates.length ? { setHeartRates: n.setHeartRates } : {}),
            ...(n.cardioEnrichment.length ? { cardioEnrichment: n.cardioEnrichment } : {}),
          },
        });
      } else {
        // A server that doesn't announce the patch (app-config `gymHrPatch`) would refuse it: the
        // whole sets and cardio go instead, as before (#352).
        await enqueue(db, { entity: 'workout_sessions', clientId: r.clientId, op: 'update', payload: { enrichment: n.enrichment, sets: n.sets, cardio: n.cardio } });
      }
      updated += 1;
    }
    return updated;
  } catch {
    return 0;
  }
}

/** Reads now and on each foreground while the server has activities. Returns the stop. */
export function installGymHeartRate(db: Db, clock: () => number, enabled: () => boolean): () => void {
  const run = () => {
    if (enabled()) void rereadGymNumbers(db, clock());
  };
  run();
  const sub = AppState.addEventListener('change', (s) => {
    if (s === 'active') run();
  });
  return () => sub.remove();
}
