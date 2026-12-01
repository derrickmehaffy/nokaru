/**
 * Health Connect numbers for a workout's window (docs/contracts/activity.md §2 and §4): heart rate,
 * active calories and distance, with the apps they came from ("from Zepp").
 *
 * - The permissions are asked once, when the user first reaches a workout summary, and each is
 *   optional: without one, its numbers stay null and the workout still saves.
 * - Everything sent matches what the server accepts, so one strap artifact never blocks a sync:
 *   heart rate is rounded and must be 20–250 (else null), max is dropped when below the average,
 *   calories and distance keep 1 decimal within their ranges, and `from` keeps only real package
 *   names (at most 10).
 * - Health data: never logged.
 */
import Storage from 'expo-sqlite/kv-store';

import { isoWithOffset } from '@/data/clock';
import { grantedWorkoutReads, hcStatus, requestWorkoutReads, workoutWindowTotals, type WindowTotals } from '@/features/health/hc';
import type { ActivityEnrichment } from './schema';

/** Set once the workout reads have been asked for (never asked again; Settings can change them). */
export const WORKOUT_READS_ASKED_KEY = 'hc.workoutReadsAsked';

const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const MAX_FROM = 10;

const oneDecimal = (n: number) => Math.round(n * 10) / 10;
const hr = (n: number | null): number | null => {
  if (n == null || !Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= 20 && r <= 250 ? r : null;
};
const within = (n: number | null, max: number): number | null => {
  if (n == null || !Number.isFinite(n)) return null;
  const r = oneDecimal(n);
  return r >= 0 && r <= max ? r : null;
};

/** The stored/sent enrichment for raw window totals, read at `readAtMs`. Pure. */
export function toEnrichment(t: WindowTotals, readAtMs: number): ActivityEnrichment {
  const avgHr = hr(t.avgHr);
  let maxHr = hr(t.maxHr);
  if (avgHr != null && maxHr != null && maxHr < avgHr) maxHr = null;
  const from = [...new Set(t.origins.map((o) => o.trim()))].filter((o) => o.length <= 255 && PACKAGE.test(o)).slice(0, MAX_FROM);
  return {
    avgHr,
    maxHr,
    activeKcal: within(t.activeKcal, 10_000),
    distanceM: within(t.distanceM, 1_000_000),
    from,
    readAt: isoWithOffset(readAtMs),
  };
}

/** True when a read found nothing yet (every number null): the strap may not have synced. */
export function enrichmentEmpty(e: ActivityEnrichment | null | undefined): boolean {
  return !e || (e.avgHr == null && e.maxHr == null && e.activeKcal == null && e.distanceM == null);
}

/**
 * Asks for the workout reads the first time only (Health Connect's own sheet). Skipped when Health
 * Connect is missing or every read is already granted. Never throws.
 */
export async function askWorkoutReadsOnce(): Promise<void> {
  try {
    if (Storage.getItemSync(WORKOUT_READS_ASKED_KEY)) return;
    if ((await hcStatus()) !== 'available') return;
    if ((await grantedWorkoutReads()).size === 3) return;
    Storage.setItemSync(WORKOUT_READS_ASKED_KEY, '1');
    await requestWorkoutReads();
  } catch {
    // The workout works without it.
  }
}

/**
 * Reads the window [startMs, endMs]. null when no workout read is granted (nothing was read, as
 * opposed to "read, nothing there yet", which is an enrichment with every number null).
 */
export async function readEnrichment(startMs: number, endMs: number, now: number): Promise<ActivityEnrichment | null> {
  try {
    const reads = await grantedWorkoutReads();
    if (reads.size === 0) return null;
    const totals = await workoutWindowTotals(new Date(startMs).toISOString(), new Date(endMs).toISOString(), reads);
    return toEnrichment(totals, now);
  } catch {
    return null;
  }
}

/** Friendly names for the apps that usually write workout data; else the package name's last part. */
const APP_NAMES: Record<string, string> = {
  'com.huami.watch.hmwatchmanager': 'Zepp',
  'com.xiaomi.wearable': 'Mi Fitness',
  'com.mi.health': 'Mi Fitness',
  'com.google.android.apps.fitness': 'Fit',
  'com.samsung.android.app.health': 'Samsung Health',
  'com.sec.android.app.shealth': 'Samsung Health',
  'com.fitbit.FitbitMobile': 'Fitbit',
  'com.garmin.android.apps.connectmobile': 'Garmin Connect',
  'com.strava': 'Strava',
  'com.ouraring.oura': 'Oura',
  'com.whoop.android': 'WHOOP',
  'com.polar.polarflow': 'Polar Flow',
};

/** "Zepp", "Zepp and Strava": the source apps, without Nokaru itself. */
export function sourceNames(from: readonly string[], ownPackage = 'app.nokaru'): string {
  const names = [
    ...new Set(
      from
        .filter((p) => p !== ownPackage && !p.startsWith(`${ownPackage}.`))
        .map((p) => APP_NAMES[p] ?? p.split('.').pop()!.replace(/^./, (c) => c.toUpperCase())),
    ),
  ];
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
