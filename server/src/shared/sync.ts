/**
 * Sync rules shared by the app and the server (docs/contracts/sync.md).
 *
 * Tombstones are kept {@link TOMBSTONE_RETENTION_DAYS} days, then deleted for good by a daily job.
 * A client whose last successful pull is older than that may have missed a deletion it can no
 * longer see, so it must drop its copy and pull everything again.
 */
export const TOMBSTONE_RETENTION_DAYS = 90;

/** Margin under the retention, for clock skew and the purge running at any hour of the day. */
const RESYNC_MARGIN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a client must do a full re-pull: it has never pulled, or its last successful pull
 * (an ISO time) is more than 83 days (90 minus a 7-day margin) before `now`.
 */
export function needsFullResync(lastPullAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!lastPullAt) return true;
  const last = Date.parse(lastPullAt);
  if (Number.isNaN(last)) return true;
  return now.getTime() - last > (TOMBSTONE_RETENTION_DAYS - RESYNC_MARGIN_DAYS) * DAY_MS;
}
