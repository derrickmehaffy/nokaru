/**
 * Re-reads (docs/contracts/activity.md §3): Zepp and other band apps write to Health Connect only
 * after the band syncs, so a workout saved straight after finishing usually has no numbers yet.
 * Each time the app comes to the foreground (at most every 10 minutes), Nokaru's own workouts
 * that ended in the last 48 hours and still have no numbers are read again. A read that finds
 * numbers replaces `enrichment` through the outbox (with a new `readAt`). An empty read writes
 * nothing, so an idle app never churns the outbox.
 */
import { and, eq, gte, isNull } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import { AppState } from 'react-native';

import type { Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { enrichmentEmpty, readEnrichment } from './enrichment';
import { activitySessions } from './schema';

export const REREAD_WINDOW_MS = 48 * 3_600_000;
export const REREAD_EVERY_MS = 10 * 60_000;
export const REREAD_AT_KEY = 'activity.enrichmentRereadAt';

/** Re-reads the recent workouts that are still waiting for numbers. Returns how many it updated. Never throws. */
export async function rereadWorkoutEnrichment(db: Db, now: number): Promise<number> {
  try {
    const last = Number(Storage.getItemSync(REREAD_AT_KEY) ?? 0);
    if (Number.isFinite(last) && now - last < REREAD_EVERY_MS && now >= last) return 0;
    Storage.setItemSync(REREAD_AT_KEY, String(now));
    const since = new Date(now - REREAD_WINDOW_MS).toISOString();
    const rows = db
      .select()
      .from(activitySessions)
      .where(and(isNull(activitySessions.deletedAt), eq(activitySessions.source, 'nokaru'), gte(activitySessions.endedAt, since)))
      .all()
      .filter((r) => enrichmentEmpty(r.enrichment));
    let updated = 0;
    for (const r of rows) {
      const e = await readEnrichment(Date.parse(r.startedAt), Date.parse(r.endedAt), now);
      // null: no read granted (nothing more to try this time); empty: the band hasn't synced yet
      if (e == null) return updated;
      if (enrichmentEmpty(e)) continue;
      await enqueue(db, { entity: 'activity_sessions', clientId: r.clientId, op: 'update', payload: { enrichment: e } });
      updated += 1;
    }
    return updated;
  } catch {
    return 0;
  }
}

/** Re-reads now and whenever the app comes back to the foreground, while the server has activities. Returns the stop. */
export function installWorkoutRereads(db: Db, clock: () => number, enabled: () => boolean): () => void {
  const run = () => {
    if (enabled()) void rereadWorkoutEnrichment(db, clock());
  };
  run();
  const sub = AppState.addEventListener('change', (s) => {
    if (s === 'active') run();
  });
  return () => sub.remove();
}
