/**
 * Health Connect adapter: the only file that imports react-native-health-connect.
 *
 * Steps read only (phase 2). Every function degrades instead of throwing when Health Connect is
 * missing (iOS, an old Android without the provider, a build without the native module):
 * `hcStatus` says 'unavailable', permission checks say false, `stepsByLocalDay` returns [].
 *
 * Timezone caveat (library 4.1.3): `aggregateGroupByPeriod` takes the range as instants and the
 * native side turns them into wall-clock times in the DEVICE zone (`ZoneId.systemDefault()`),
 * then slices it into 1-day periods. Buckets come back as offset-less LocalDateTime strings
 * ("2026-11-01T00:00"). So we send the range as local midnights in the profile zone `tz`, and
 * each bucket's local date is the date part of its `startTime`. That is exact while the profile
 * zone equals the device zone (the normal case). If they differ, day boundaries are the device's
 * midnights shifted by the zone difference, and a day's total can straddle two profile days.
 */
import {
  aggregateGroupByPeriod,
  getGrantedPermissions,
  getSdkStatus,
  initialize,
  openHealthConnectSettings,
  requestPermission,
  SdkAvailabilityStatus,
} from 'react-native-health-connect';

export type HcStatus = 'available' | 'needsUpdate' | 'unavailable';

export interface LocalDaySteps {
  localDate: string;
  steps: number;
}

/** Iteration guard (constraints: HC reads ≤1000, then throw). */
export const MAX_DAYS = 1000;

const STEPS_READ = { accessType: 'read', recordType: 'Steps' } as const;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Api = typeof import('./hc');
let fake: Partial<Api> | null = null;

/** Replaces any of the adapter's functions in tests (and resets the client). null restores the real ones. */
export function setHcForTests(next: Partial<Api> | null): void {
  fake = next;
  ready = null;
}

let ready: Promise<boolean> | null = null;

/** initialize() once per process; a failed attempt is retried next time. */
async function ensureClient(): Promise<boolean> {
  ready ??= initialize().catch(() => false);
  const ok = await ready;
  if (!ok) ready = null;
  return ok;
}

/** Whether Health Connect can be used on this device. Never throws. */
export async function hcStatus(): Promise<HcStatus> {
  if (fake?.hcStatus) return fake.hcStatus();
  try {
    const s = await getSdkStatus();
    if (s === SdkAvailabilityStatus.SDK_AVAILABLE) return 'available';
    if (s === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) return 'needsUpdate';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}

async function usable(): Promise<boolean> {
  return (await hcStatus()) === 'available' && (await ensureClient());
}

const isStepsRead = (p: { recordType?: string; accessType?: string }) =>
  p.recordType === STEPS_READ.recordType && p.accessType === STEPS_READ.accessType;

/** True when Nokaru holds READ_STEPS. False when HC is missing or the check fails. */
export async function hasStepsPermission(): Promise<boolean> {
  if (fake?.hasStepsPermission) return fake.hasStepsPermission();
  try {
    if (!(await usable())) return false;
    return (await getGrantedPermissions()).some((p) => isStepsRead(p as { recordType?: string; accessType?: string }));
  } catch {
    return false;
  }
}

/** Shows Health Connect's permission sheet for steps read. Resolves to whether it was granted. */
export async function requestStepsPermission(): Promise<boolean> {
  if (fake?.requestStepsPermission) return fake.requestStepsPermission();
  try {
    if (!(await usable())) return false;
    return (await requestPermission([STEPS_READ])).some((p) => isStepsRead(p as { recordType?: string; accessType?: string }));
  } catch {
    return false;
  }
}

/** Opens Health Connect's own settings. A no-op when it is missing. */
export async function openHcSettings(): Promise<void> {
  if (fake?.openHcSettings) return fake.openHcSettings();
  try {
    if ((await hcStatus()) === 'unavailable') return;
    openHealthConnectSettings();
  } catch {
    // Nothing to open.
  }
}

/**
 * Steps per local day for fromDate..toDate inclusive (YYYY-MM-DD), via aggregateGroupByPeriod with
 * a 1-day period over a local time range (never aggregateGroupByDuration: its buckets shift on
 * Android 14+, library #279). Sorted by date; days Health Connect returns no bucket for are absent.
 * [] when HC is unavailable. Native errors (a revoked permission, a quota) are rethrown.
 * See the timezone caveat at the top of this file.
 */
export async function stepsByLocalDay(fromDate: string, toDate: string, tz: string): Promise<LocalDaySteps[]> {
  if (fake?.stepsByLocalDay) return fake.stepsByLocalDay(fromDate, toDate, tz);
  if (!LOCAL_DATE.test(fromDate) || !LOCAL_DATE.test(toDate) || fromDate > toDate) {
    throw new Error(`stepsByLocalDay: bad range ${fromDate}..${toDate}`);
  }
  const days = dayCount(fromDate, toDate);
  if (days > MAX_DAYS) throw new Error(`stepsByLocalDay: ${days} days is over the ${MAX_DAYS}-day limit`);
  if (!(await usable())) return [];

  const buckets = await aggregateGroupByPeriod({
    recordType: 'Steps',
    timeRangeFilter: {
      operator: 'between',
      startTime: zonedMidnightIso(fromDate, tz),
      endTime: zonedMidnightIso(addDays(toDate, 1), tz),
    },
    timeRangeSlicer: { period: 'DAYS', length: 1 },
  });
  if (buckets.length > MAX_DAYS) throw new Error(`stepsByLocalDay: ${buckets.length} buckets is over the limit`);

  const byDate = new Map<string, number>();
  for (const b of buckets) {
    const localDate = b.startTime.slice(0, 10);
    if (!LOCAL_DATE.test(localDate) || localDate < fromDate || localDate > toDate) continue;
    const steps = Math.max(0, Math.round(Number(b.result?.COUNT_TOTAL) || 0));
    // Two buckets on one date only happen when the device and profile zones differ: keep the total.
    byDate.set(localDate, (byDate.get(localDate) ?? 0) + steps);
  }
  return [...byDate.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([localDate, steps]) => ({ localDate, steps }));
}

const DAY_MS = 86_400_000;
const utcOf = (localDate: string) => Date.parse(`${localDate}T00:00:00Z`);

function addDays(localDate: string, n: number): string {
  return new Date(utcOf(localDate) + n * DAY_MS).toISOString().slice(0, 10);
}

function dayCount(fromDate: string, toDate: string): number {
  return Math.round((utcOf(toDate) - utcOf(fromDate)) / DAY_MS) + 1;
}

/** Offset of `tz` from UTC at instant `at`, in ms (positive east of UTC). */
function offsetMs(at: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(at));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return wall - Math.floor(at / 1000) * 1000;
}

/** The instant of 00:00 on `localDate` in `tz`, as an ISO string (two passes, for DST days). */
export function zonedMidnightIso(localDate: string, tz: string): string {
  const wall = utcOf(localDate);
  let at = wall - offsetMs(wall, tz);
  at = wall - offsetMs(at, tz);
  return new Date(at).toISOString();
}
