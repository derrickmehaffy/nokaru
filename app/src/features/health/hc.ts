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
  aggregateRecord,
  deleteRecordsByUuids,
  getChanges,
  insertRecords,
  readRecords,
  getGrantedPermissions,
  getSdkStatus,
  initialize,
  openHealthConnectSettings,
  requestPermission,
  SdkAvailabilityStatus,
} from 'react-native-health-connect';
import { PermissionsAndroid, Platform } from 'react-native';

import type { HcSleepSession } from './sleep/nights';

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

// ── Workout reads (1.4.0, docs/contracts/activity.md §2 and §4) ────────────────────────────────

/** The Health Connect record types a workout's numbers come from. */
export type WorkoutRead = 'HeartRate' | 'ActiveCaloriesBurned' | 'Distance' | 'TotalCaloriesBurned';
/**
 * TotalCaloriesBurned (1.7, Research #496): a fallback for watches that write only a total. Read
 * only over a workout's own window, never a whole day, and only when active calories came back empty.
 */
export const WORKOUT_READS: readonly WorkoutRead[] = ['HeartRate', 'ActiveCaloriesBurned', 'Distance', 'TotalCaloriesBurned'];

const readOf = (recordType: WorkoutRead) => ({ accessType: 'read', recordType }) as const;
const grantedReads = (ps: readonly unknown[]): Set<WorkoutRead> => {
  const out = new Set<WorkoutRead>();
  for (const p of ps as { recordType?: string; accessType?: string }[]) {
    if (p.accessType === 'read' && (WORKOUT_READS as readonly string[]).includes(p.recordType ?? '')) out.add(p.recordType as WorkoutRead);
  }
  return out;
};

/** Which workout reads Nokaru holds. Empty when Health Connect is missing or the check fails. */
export async function grantedWorkoutReads(): Promise<Set<WorkoutRead>> {
  if (fake?.grantedWorkoutReads) return fake.grantedWorkoutReads();
  try {
    if (!(await usable())) return new Set();
    return grantedReads(await getGrantedPermissions());
  } catch {
    return new Set();
  }
}

/**
 * Health Connect's sheet for the workout reads (heart rate, active and total calories, distance), or
 * just `only` of them. Each is optional: resolves to the ones granted (empty when HC is missing, the
 * sheet fails or all are declined).
 */
export async function requestWorkoutReads(only?: readonly WorkoutRead[]): Promise<Set<WorkoutRead>> {
  if (fake?.requestWorkoutReads) return fake.requestWorkoutReads(only);
  try {
    if (!(await usable())) return new Set();
    return grantedReads(await requestPermission((only ?? WORKOUT_READS).map(readOf)));
  } catch {
    return new Set();
  }
}

/** Raw Health Connect totals over one window. A number is null when there's no data, no permission, or the read failed. */
export interface WindowTotals {
  avgHr: number | null;
  maxHr: number | null;
  activeKcal: number | null;
  /**
   * Total calories (resting included) over the window: read only when activeKcal is null, and kept
   * only when an app wrote them (Health Connect can fill a total from resting-rate estimates alone).
   */
  totalKcal: number | null;
  distanceM: number | null;
  /** Package names of the apps that wrote the data, as Health Connect reports them. */
  origins: string[];
}

const positive = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);

/**
 * Totals for [startIso, endIso] from Health Connect's aggregates, which de-duplicate overlapping
 * writers. Each record type is read on its own, so a missing permission or a failed read leaves
 * just its numbers null. Never throws; everything null when HC is unavailable. Values are as read
 * (enrichment.ts rounds and range-checks them before they're stored or sent).
 */
export async function workoutWindowTotals(startIso: string, endIso: string, reads: ReadonlySet<WorkoutRead>): Promise<WindowTotals> {
  if (fake?.workoutWindowTotals) return fake.workoutWindowTotals(startIso, endIso, reads);
  const out: WindowTotals = { avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [] };
  if (reads.size === 0 || !(await usable())) return out;
  const timeRangeFilter = { operator: 'between', startTime: startIso, endTime: endIso } as const;
  const origins = new Set<string>();
  const note = (r: { dataOrigins?: unknown }) => {
    if (Array.isArray(r.dataOrigins)) for (const o of r.dataOrigins) if (typeof o === 'string') origins.add(o);
  };
  if (reads.has('HeartRate')) {
    try {
      const r = await aggregateRecord({ recordType: 'HeartRate', timeRangeFilter });
      out.avgHr = positive(r.BPM_AVG);
      out.maxHr = positive(r.BPM_MAX);
      if (out.avgHr != null) note(r);
    } catch {
      // stays null
    }
  }
  if (reads.has('ActiveCaloriesBurned')) {
    try {
      const r = await aggregateRecord({ recordType: 'ActiveCaloriesBurned', timeRangeFilter });
      out.activeKcal = positive(r.ACTIVE_CALORIES_TOTAL?.inKilocalories);
      if (out.activeKcal != null) note(r);
    } catch {
      // stays null
    }
  }
  // The fallback (#496): only this window, only without active calories, only with a writing app
  if (out.activeKcal == null && reads.has('TotalCaloriesBurned')) {
    try {
      const r = await aggregateRecord({ recordType: 'TotalCaloriesBurned', timeRangeFilter });
      const writers = Array.isArray(r.dataOrigins) ? r.dataOrigins.filter((o: unknown) => typeof o === 'string' && o !== '') : [];
      out.totalKcal = writers.length > 0 ? positive(r.ENERGY_TOTAL?.inKilocalories) : null;
      if (out.totalKcal != null) note(r);
    } catch {
      // stays null
    }
  }
  if (reads.has('Distance')) {
    try {
      const r = await aggregateRecord({ recordType: 'Distance', timeRangeFilter });
      out.distanceM = positive(r.DISTANCE?.inMeters);
      if (out.distanceM != null) note(r);
    } catch {
      // stays null
    }
  }
  out.origins = [...origins].sort();
  return out;
}

// ── Imports (1.4.0, docs/contracts/activity.md §3 and §4) ──────────────────────────────────────

export interface ImportGrants {
  /** READ_EXERCISE: other apps' workouts can be read. */
  exercise: boolean;
  /** READ_HEALTH_DATA_HISTORY (Android 14+): reads reach past the last 30 days. */
  history: boolean;
}

const EXERCISE_READ = { accessType: 'read', recordType: 'ExerciseSession' } as const;
const HISTORY_READ = { accessType: 'read', recordType: 'ReadHealthDataHistory' } as const;
const HISTORY_PERMISSION = 'android.permission.health.READ_HEALTH_DATA_HISTORY';

/**
 * The library (4.1.3) can request the history permission but never lists it among the granted ones
 * (PermissionUtils.mapPermissionResult only maps record types and background access). From Android 14
 * Health Connect permissions are runtime permissions, so Android itself answers.
 */
async function historyGranted(listed: boolean): Promise<boolean> {
  if (listed) return true;
  if (Platform.OS !== 'android' || Number(Platform.Version) < 34) return false;
  try {
    return await PermissionsAndroid.check(HISTORY_PERMISSION as Parameters<typeof PermissionsAndroid.check>[0]);
  } catch {
    return false;
  }
}

const importGrants = async (ps: readonly unknown[]): Promise<ImportGrants> => {
  const list = ps as { recordType?: string; accessType?: string }[];
  const has = (t: string) => list.some((p) => p.accessType === 'read' && p.recordType === t);
  return { exercise: has(EXERCISE_READ.recordType), history: await historyGranted(has(HISTORY_READ.recordType)) };
};

/** What Nokaru holds for imports. Both false when Health Connect is missing or the check fails. */
export async function grantedImportReads(): Promise<ImportGrants> {
  if (fake?.grantedImportReads) return fake.grantedImportReads();
  try {
    if (!(await usable())) return { exercise: false, history: false };
    return await importGrants(await getGrantedPermissions());
  } catch {
    return { exercise: false, history: false };
  }
}

/**
 * Health Connect's sheet for importing: exercise, plus the workout reads (an import's numbers come
 * from the same window reads), plus history only when `history`. Resolves to what's held after.
 */
export async function requestImportReads(history: boolean): Promise<ImportGrants> {
  if (fake?.requestImportReads) return fake.requestImportReads(history);
  try {
    if (!(await usable())) return { exercise: false, history: false };
    await requestPermission([EXERCISE_READ, ...WORKOUT_READS.map(readOf), ...(history ? [HISTORY_READ] : [])]);
    return await importGrants(await getGrantedPermissions());
  } catch {
    return { exercise: false, history: false };
  }
}

/** An exercise session another app wrote to Health Connect, as the import needs it. */
export interface HcExercise {
  id: string;
  /** Package name of the app that wrote it. */
  origin: string;
  exerciseType: number;
  startTime: string;
  endTime: string;
  /** Segments marked paused (or rest), as written. */
  paused: { startTime: string; endTime: string }[];
}

/** At most this many exercise sessions are read in one pass (Health Connect pages them). */
export const MAX_EXERCISE_READS = 500;
const PAGE_SIZE = 100;
/** ExerciseSegmentType.PAUSE and REST in Health Connect (library 4.1.3 constants). */
const PAUSED_SEGMENTS = new Set([39, 44]);

/**
 * Exercise sessions in [startIso, endIso], newest first, at most MAX_EXERCISE_READS: past the cap
 * it's the oldest that wait, never the newest (QA on #349: oldest first, a year of history over
 * 500 sessions read the same 500 every pass and new workouts never came in). The import plans them
 * in its own fixed order. Records without an id, an origin or a positive span are skipped. [] when
 * Health Connect is missing; a native error (no permission, a quota) is rethrown so the import can
 * stop for now.
 */
export async function exerciseSessions(startIso: string, endIso: string): Promise<HcExercise[]> {
  if (fake?.exerciseSessions) return fake.exerciseSessions(startIso, endIso);
  if (!(await usable())) return [];
  const out: HcExercise[] = [];
  let pageToken: string | undefined;
  do {
    const res = await readRecords('ExerciseSession', {
      timeRangeFilter: { operator: 'between', startTime: startIso, endTime: endIso },
      ascendingOrder: false,
      pageSize: PAGE_SIZE,
      ...(pageToken ? { pageToken } : {}),
    });
    for (const r of res.records) {
      const id = r.metadata?.id;
      const origin = r.metadata?.dataOrigin;
      if (!id || !origin || !(Date.parse(r.endTime) > Date.parse(r.startTime))) continue;
      out.push({
        id,
        origin,
        exerciseType: r.exerciseType,
        startTime: r.startTime,
        endTime: r.endTime,
        paused: (r.segments ?? []).filter((g) => PAUSED_SEGMENTS.has(g.segmentType)).map((g) => ({ startTime: g.startTime, endTime: g.endTime })),
      });
      if (out.length >= MAX_EXERCISE_READS) return out;
    }
    pageToken = res.pageToken || undefined;
  } while (pageToken);
  return out;
}

// ── Gym heart rate (1.4.0, docs/contracts/activity.md §2: per-set summaries) ────────────────────

/** One heart-rate reading: the instant (ms) and beats per minute. */
export interface HrSample {
  at: number;
  bpm: number;
}

/** At most this many samples are read for one gym session (a band writes about one a second). */
export const MAX_HR_SAMPLES = 30_000;

/**
 * Every heart-rate sample in [startIso, endIso], oldest first, at most MAX_HR_SAMPLES. Samples
 * outside the window or not a positive number are dropped. [] when Health Connect is missing or a
 * read fails (no permission, a quota): the summaries just stay null. Never logged.
 */
export async function heartRateSamples(startIso: string, endIso: string): Promise<HrSample[]> {
  if (fake?.heartRateSamples) return fake.heartRateSamples(startIso, endIso);
  const from = Date.parse(startIso);
  const to = Date.parse(endIso);
  const out: HrSample[] = [];
  try {
    if (!(await usable())) return [];
    let pageToken: string | undefined;
    do {
      const res = await readRecords('HeartRate', {
        timeRangeFilter: { operator: 'between', startTime: startIso, endTime: endIso },
        ascendingOrder: true,
        pageSize: 1000,
        ...(pageToken ? { pageToken } : {}),
      });
      for (const r of res.records) {
        for (const smp of r.samples ?? []) {
          const at = Date.parse(smp.time);
          const bpm = smp.beatsPerMinute;
          if (Number.isFinite(at) && at >= from && at <= to && typeof bpm === 'number' && bpm > 0) out.push({ at, bpm });
          if (out.length >= MAX_HR_SAMPLES) return out.sort((a, b) => a.at - b.at);
        }
      }
      pageToken = res.pageToken || undefined;
    } while (pageToken);
  } catch {
    return [];
  }
  return out.sort((a, b) => a.at - b.at);
}


// ── Weight (backlog P3, docs/superpowers/specs/2026-12-02-hc-weigh-ins-design.md) ─────────────────

const WEIGHT_READ = { accessType: 'read', recordType: 'Weight' } as const;
const isWeightRead = (p: { recordType?: string; accessType?: string }) => p.recordType === WEIGHT_READ.recordType && p.accessType === WEIGHT_READ.accessType;

/** True when Nokaru holds READ_WEIGHT. False when Health Connect is missing or the check fails. */
export async function hasWeightPermission(): Promise<boolean> {
  if (fake?.hasWeightPermission) return fake.hasWeightPermission();
  try {
    if (!(await usable())) return false;
    return (await getGrantedPermissions()).some((p) => isWeightRead(p as { recordType?: string; accessType?: string }));
  } catch {
    return false;
  }
}

/** Health Connect's sheet for weight read only (asked when the user turns on Weight from your scale). */
export async function requestWeightPermission(): Promise<boolean> {
  if (fake?.requestWeightPermission) return fake.requestWeightPermission();
  try {
    if (!(await usable())) return false;
    return (await requestPermission([WEIGHT_READ])).some((p) => isWeightRead(p as { recordType?: string; accessType?: string }));
  } catch {
    return false;
  }
}

/** A weigh-in another app wrote to Health Connect, as the import needs it. */
export interface HcWeight {
  /** Health Connect's record id: the row's `externalId`. */
  id: string;
  /** Package name of the app that wrote it. */
  origin: string;
  /** The instant, ISO. */
  time: string;
  /** The record's own UTC offset in seconds, when it has one (Android ≤ 13 writers may not). */
  offsetSeconds: number | null;
  kg: number;
  /** Recorded automatically (a scale), not typed into the other app. */
  automatic: boolean;
  /**
   * A developer sample (Developer options, __DEV__ builds only): written by Nokaru itself, so its
   * origin is our own package, which the import otherwise always skips (readWeights.importable).
   */
  devSample?: boolean;
}

/** RecordingMethod.AUTOMATICALLY_RECORDED in Health Connect. */
const AUTOMATICALLY_RECORDED = 2;
/** At most this many weigh-ins in one read (Health Connect pages them). */
export const MAX_WEIGHT_READS = 1000;

type RawWeight = {
  time?: string;
  zoneOffset?: { totalSeconds?: number } | null;
  weight?: { inKilograms?: number };
  metadata?: { id?: string; dataOrigin?: string; recordingMethod?: number; clientRecordId?: string };
};

/** The clientRecordId prefix of the developer sample weigh-ins (insertSampleWeights). */
export const SAMPLE_WEIGHT_PREFIX = 'nokaru-dev-sample-weight-';

/** A Health Connect record id as it's stored in `externalId` (Security on P3): anything else is skipped. */
const HC_ID = /^[A-Za-z0-9-]{1,64}$/;
/** A Health Connect record id as `externalId` stores it (Security on P3). */
export const isHcId = (id: unknown): id is string => typeof id === 'string' && HC_ID.test(id);

/**
 * A record as the import needs it, or null (skipped): an id that isn't a Health Connect id, no
 * origin, no valid time, or a weight that isn't a number within the shared bounds (20–400 kg).
 */
function weightOf(r: RawWeight): HcWeight | null {
  const id = r.metadata?.id;
  const origin = r.metadata?.dataOrigin;
  const kg = r.weight?.inKilograms;
  if (typeof id !== 'string' || !HC_ID.test(id) || typeof origin !== 'string' || origin === '') return null;
  if (!r.time || !Number.isFinite(Date.parse(r.time)) || typeof kg !== 'number' || !Number.isFinite(kg) || !(kg > 20 && kg < 400)) return null;
  const off = r.zoneOffset?.totalSeconds;
  const w: HcWeight = { id, origin, time: r.time, offsetSeconds: typeof off === 'number' && Number.isFinite(off) ? off : null, kg, automatic: r.metadata?.recordingMethod === AUTOMATICALLY_RECORDED };
  // Only a __DEV__ build ever marks one (a release bundle has __DEV__ false)
  if (__DEV__ && typeof r.metadata?.clientRecordId === 'string' && r.metadata.clientRecordId.startsWith(SAMPLE_WEIGHT_PREFIX)) w.devSample = true;
  return w;
}

/**
 * Weigh-ins in [startIso, endIso] from every app, oldest first, at most MAX_WEIGHT_READS. [] when
 * Health Connect is missing; a native error (no permission, a quota) is rethrown.
 */
export async function weightRecords(startIso: string, endIso: string): Promise<HcWeight[]> {
  if (fake?.weightRecords) return fake.weightRecords(startIso, endIso);
  if (!(await usable())) return [];
  const out: HcWeight[] = [];
  let pageToken: string | undefined;
  do {
    const res = await readRecords('Weight', {
      timeRangeFilter: { operator: 'between', startTime: startIso, endTime: endIso },
      ascendingOrder: true,
      pageSize: PAGE_SIZE,
      ...(pageToken ? { pageToken } : {}),
    });
    for (const r of res.records) {
      const w = weightOf(r as RawWeight);
      if (w) out.push(w);
      if (out.length >= MAX_WEIGHT_READS) return out;
    }
    pageToken = res.pageToken || undefined;
  } while (pageToken);
  return out;
}

export interface WeightChanges {
  upserts: HcWeight[];
  deletions: string[];
  nextToken: string;
  /** The token was too old: re-read by time instead (brief 01 §3). */
  expired: boolean;
  hasMore: boolean;
}

/**
 * One page of weight changes since `token`. Without a token, Health Connect issues a fresh one and
 * the page is empty: that's how the first token is taken. A native error is rethrown.
 */
export async function weightChanges(token: string | null): Promise<WeightChanges> {
  if (fake?.weightChanges) return fake.weightChanges(token);
  if (!(await usable())) return { upserts: [], deletions: [], nextToken: token ?? '', expired: false, hasMore: false };
  const res = await getChanges(token ? { changesToken: token } : { recordTypes: ['Weight'] });
  return {
    upserts: res.upsertionChanges.map((c) => weightOf(c.record as RawWeight)).filter((w): w is HcWeight => w !== null),
    deletions: res.deletionChanges.map((d) => d.recordId).filter((id) => typeof id === 'string' && id !== ''),
    nextToken: res.nextChangesToken,
    expired: res.changesTokenExpired,
    hasMore: res.hasMore,
  };
}

// ── Developer sample weigh-ins (__DEV__ only; Security on P3) ──────────────────────────────────

/** The sample values: obviously synthetic, at 07:00 on the last three days. */
export const SAMPLE_WEIGHTS_KG = [70.0, 70.4, 69.8] as const;
const WEIGHT_WRITE = { accessType: 'write', recordType: 'Weight' } as const;

function devOnly(): void {
  if (!__DEV__) throw new Error('Sample weigh-ins are a development tool only');
}

/**
 * Writes the three sample weigh-ins into this emulator's Health Connect (asking for the debug-only
 * WRITE_WEIGHT first). Needs a dev prebuild with NOKARU_HC_DEV_WRITE=1. Returns how many were written.
 */
export async function insertSampleWeights(nowMs: number): Promise<number> {
  devOnly();
  if (!(await usable())) return 0;
  const granted = await requestPermission([WEIGHT_WRITE]);
  if (!granted.some((p) => (p as { accessType?: string }).accessType === 'write')) throw new Error('Allow writing weight in Health Connect first (a dev build with NOKARU_HC_DEV_WRITE=1).');
  const day = 86_400_000;
  const base = new Date(nowMs);
  base.setHours(7, 0, 0, 0);
  const records = SAMPLE_WEIGHTS_KG.map((kg, i) => ({
    recordType: 'Weight' as const,
    time: new Date(base.getTime() - (SAMPLE_WEIGHTS_KG.length - 1 - i) * day).toISOString(),
    weight: { unit: 'kilograms' as const, value: kg },
    metadata: { clientRecordId: `${SAMPLE_WEIGHT_PREFIX}${i}`, recordingMethod: AUTOMATICALLY_RECORDED },
  }));
  return (await insertRecords(records as never)).length;
}

/** Deletes the sample weigh-ins from Health Connect, by the clientRecordIds insertSampleWeights set. */
export async function deleteSampleWeights(): Promise<void> {
  devOnly();
  if (!(await usable())) return;
  await deleteRecordsByUuids('Weight', [], SAMPLE_WEIGHTS_KG.map((_, i) => `${SAMPLE_WEIGHT_PREFIX}${i}`));
}

// ── Sleep (P7, docs/superpowers/specs/2026-12-02-sleep-app-design.md) ─────────────────────────────

const SLEEP_READ = { accessType: 'read', recordType: 'SleepSession' } as const;
const isSleepRead = (p: { recordType?: string; accessType?: string }) => p.recordType === SLEEP_READ.recordType && p.accessType === SLEEP_READ.accessType;

/** True when Nokaru holds READ_SLEEP. False when Health Connect is missing or the check fails. */
export async function hasSleepPermission(): Promise<boolean> {
  if (fake?.hasSleepPermission) return fake.hasSleepPermission();
  try {
    if (!(await usable())) return false;
    return (await getGrantedPermissions()).some((p) => isSleepRead(p as { recordType?: string; accessType?: string }));
  } catch {
    return false;
  }
}

/** Health Connect's sheet for sleep read only (asked when the user turns on Sleep from your watch). */
export async function requestSleepPermission(): Promise<boolean> {
  if (fake?.requestSleepPermission) return fake.requestSleepPermission();
  try {
    if (!(await usable())) return false;
    return (await requestPermission([SLEEP_READ])).some((p) => isSleepRead(p as { recordType?: string; accessType?: string }));
  } catch {
    return false;
  }
}

/** At most this many sleep sessions in one read (30 nights with naps and splits fit easily). */
export const MAX_SLEEP_READS = 500;
/** At most this many stages kept per session (a night has a few dozen). */
const MAX_STAGES = 500;
/** The clientRecordId prefix of the developer sample nights (insertSampleSleep). */
export const SAMPLE_SLEEP_PREFIX = 'nokaru-dev-sample-sleep-';

type RawSleep = {
  startTime?: string;
  endTime?: string;
  startZoneOffset?: { totalSeconds?: number } | null;
  endZoneOffset?: { totalSeconds?: number } | null;
  stages?: { startTime?: string; endTime?: string; stage?: number }[];
  metadata?: { id?: string; dataOrigin?: string; clientRecordId?: string };
};

const offsetOf = (o: { totalSeconds?: number } | null | undefined) => (typeof o?.totalSeconds === 'number' && Number.isFinite(o.totalSeconds) ? o.totalSeconds : null);
const isTime = (t: unknown): t is string => typeof t === 'string' && Number.isFinite(Date.parse(t));

/**
 * A session as the reader needs it, or null (skipped): not a Health Connect id, no origin, or no
 * positive span. Stages with bad times are dropped. Title and notes are never read.
 */
function sleepOf(r: RawSleep): HcSleepSession | null {
  const id = r.metadata?.id;
  const origin = r.metadata?.dataOrigin;
  if (!isHcId(id) || typeof origin !== 'string' || origin === '') return null;
  if (!isTime(r.startTime) || !isTime(r.endTime) || !(Date.parse(r.endTime) > Date.parse(r.startTime))) return null;
  const stages = (r.stages ?? [])
    // Stage values from SleepStageType only (0–6; Security on P7): anything else is dropped
    .filter((s): s is { startTime: string; endTime: string; stage: number } => isTime(s.startTime) && isTime(s.endTime) && Number.isInteger(s.stage) && (s.stage as number) >= 0 && (s.stage as number) <= 6)
    .slice(0, MAX_STAGES)
    .map((s) => ({ start: s.startTime, end: s.endTime, stage: s.stage }));
  const out: HcSleepSession = { id, origin, start: r.startTime, end: r.endTime, startOffsetSeconds: offsetOf(r.startZoneOffset), endOffsetSeconds: offsetOf(r.endZoneOffset), stages };
  // Only a __DEV__ build ever marks one (a release bundle has __DEV__ false)
  if (__DEV__ && typeof r.metadata?.clientRecordId === 'string' && r.metadata.clientRecordId.startsWith(SAMPLE_SLEEP_PREFIX)) out.devSample = true;
  return out;
}

/**
 * Sleep sessions in [startIso, endIso] from every app, oldest first, at most MAX_SLEEP_READS. []
 * when Health Connect is missing; a native error (no permission, a quota) is rethrown.
 */
export async function sleepSessions(startIso: string, endIso: string): Promise<HcSleepSession[]> {
  if (fake?.sleepSessions) return fake.sleepSessions(startIso, endIso);
  if (!(await usable())) return [];
  const out: HcSleepSession[] = [];
  let pageToken: string | undefined;
  do {
    const res = await readRecords('SleepSession', {
      timeRangeFilter: { operator: 'between', startTime: startIso, endTime: endIso },
      ascendingOrder: true,
      pageSize: PAGE_SIZE,
      ...(pageToken ? { pageToken } : {}),
    });
    for (const r of res.records) {
      const s = sleepOf(r as RawSleep);
      if (s) out.push(s);
      if (out.length >= MAX_SLEEP_READS) return out;
    }
    pageToken = res.pageToken || undefined;
  } while (pageToken);
  return out;
}

/**
 * The apps Health Connect's sleep aggregate counted for [startIso, endIso], after its own priority
 * dedupe (design §2: the priority list itself isn't readable). [] when missing or on any error.
 */
export async function sleepAggregateOrigins(startIso: string, endIso: string): Promise<string[]> {
  if (fake?.sleepAggregateOrigins) return fake.sleepAggregateOrigins(startIso, endIso);
  try {
    if (!(await usable())) return [];
    const r = await aggregateRecord({ recordType: 'SleepSession', timeRangeFilter: { operator: 'between', startTime: startIso, endTime: endIso } });
    return Array.isArray(r.dataOrigins) ? r.dataOrigins.filter((o): o is string => typeof o === 'string' && o !== '') : [];
  } catch {
    return [];
  }
}

// ── Developer sample nights (__DEV__ only, like the sample weigh-ins) ───────────────────────────

const SLEEP_WRITE = { accessType: 'write', recordType: 'SleepSession' } as const;
/** Sample nights ending on the last 14 mornings: staged, except the newest (unstaged). */
export const SAMPLE_SLEEP_NIGHTS = 14;

/**
 * Writes 14 sample nights (two weeks, so the check-in's review week always has its 4) into this
 * emulator's Health Connect (asking for the debug-only
 * WRITE_SLEEP first): 23:00 → 06:30 local, each with LIGHT/DEEP/REM/AWAKE stages except the newest. Needs a dev prebuild with NOKARU_HC_DEV_WRITE=1. Returns how many were written.
 */
export async function insertSampleSleep(nowMs: number): Promise<number> {
  devOnly();
  if (!(await usable())) return 0;
  const granted = await requestPermission([SLEEP_WRITE]);
  if (!granted.some((p) => (p as { accessType?: string; recordType?: string }).accessType === 'write' && (p as { recordType?: string }).recordType === 'SleepSession')) {
    throw new Error('Allow writing sleep in Health Connect first (a dev build with NOKARU_HC_DEV_WRITE=1).');
  }
  const day = 86_400_000;
  const min = 60_000;
  const wake = new Date(nowMs);
  wake.setHours(6, 30, 0, 0);
  if (wake.getTime() > nowMs) wake.setTime(wake.getTime() - day);
  const iso = (ms: number) => new Date(ms).toISOString();
  const records = Array.from({ length: SAMPLE_SLEEP_NIGHTS }, (_, i) => {
    const end = wake.getTime() - (SAMPLE_SLEEP_NIGHTS - 1 - i) * day;
    const start = end - 450 * min; // 7 h 30 m in bed
    const staged = i < SAMPLE_SLEEP_NIGHTS - 1;
    // 20 m light, 90 m deep, 60 m REM, 10 m awake, then light to the end: 7 h 20 m asleep
    const cuts = [0, 20, 110, 170, 180, 450];
    const kinds = [4, 5, 6, 1, 4];
    return {
      recordType: 'SleepSession' as const,
      startTime: iso(start),
      endTime: iso(end),
      stages: staged ? kinds.map((stage, k) => ({ startTime: iso(start + cuts[k] * min), endTime: iso(start + cuts[k + 1] * min), stage })) : [],
      metadata: { clientRecordId: `${SAMPLE_SLEEP_PREFIX}${i}` },
    };
  });
  return (await insertRecords(records as never)).length;
}

/** Deletes the sample nights from Health Connect, by the clientRecordIds insertSampleSleep set. */
export async function deleteSampleSleep(): Promise<void> {
  devOnly();
  if (!(await usable())) return;
  await deleteRecordsByUuids('SleepSession', [], Array.from({ length: SAMPLE_SLEEP_NIGHTS }, (_, i) => `${SAMPLE_SLEEP_PREFIX}${i}`));
}

// ── Resting heart rate and HRV (P11, docs/superpowers/specs/2026-12-02-p11-recovery-hint-design.md) ──

const RHR_READ = { accessType: 'read', recordType: 'RestingHeartRate' } as const;
const HRV_READ = { accessType: 'read', recordType: 'HeartRateVariabilityRmssd' } as const;
type Perm = { recordType?: string; accessType?: string };
const holds = (list: readonly unknown[], want: Perm) => list.some((p) => (p as Perm).recordType === want.recordType && (p as Perm).accessType === want.accessType);

/** Which of the two reads Nokaru holds. Both false when Health Connect is missing or the check fails. */
export async function recoveryPermissions(): Promise<{ restingHr: boolean; hrv: boolean }> {
  if (fake?.recoveryPermissions) return fake.recoveryPermissions();
  try {
    if (!(await usable())) return { restingHr: false, hrv: false };
    const granted = await getGrantedPermissions();
    return { restingHr: holds(granted, RHR_READ), hrv: holds(granted, HRV_READ) };
  } catch {
    return { restingHr: false, hrv: false };
  }
}

/**
 * Health Connect's sheet for both reads (asked when the user turns on the recovery hint). Each is
 * its own toggle there, and either alone is enough (brief 03 §2).
 */
export async function requestRecoveryPermissions(): Promise<{ restingHr: boolean; hrv: boolean }> {
  if (fake?.requestRecoveryPermissions) return fake.requestRecoveryPermissions();
  try {
    if (!(await usable())) return { restingHr: false, hrv: false };
    const granted = await requestPermission([RHR_READ, HRV_READ]);
    return { restingHr: holds(granted, RHR_READ), hrv: holds(granted, HRV_READ) };
  } catch {
    return { restingHr: false, hrv: false };
  }
}

/** One resting heart rate or HRV reading as the recovery reader needs it. */
export interface HcVital {
  id: string;
  origin: string;
  /** When it was taken (ISO). */
  time: string;
  offsetSeconds: number | null;
  /** bpm for resting heart rate; RMSSD in ms for HRV. */
  value: number;
  devSample?: true;
}

/** At most this many resting heart rates in one read (one a day: 35 nights fit easily). HRV has its own per-night cap. */
export const MAX_VITAL_READS = 1000;
/** The clientRecordId prefix of the developer sample readings (insertSampleRecovery). */
export const SAMPLE_RECOVERY_PREFIX = 'nokaru-dev-sample-recovery-';

type RawVital = {
  time?: string;
  zoneOffset?: { totalSeconds?: number } | null;
  beatsPerMinute?: number;
  heartRateVariabilityMillis?: number;
  metadata?: { id?: string; dataOrigin?: string; clientRecordId?: string };
};

/**
 * A reading in Health Connect's own range (resting HR 1–300 bpm, RMSSD 1–200 ms), or null
 * (skipped): not a Health Connect id, no origin, no valid time.
 */
function vitalOf(r: RawVital, kind: 'restingHr' | 'hrv'): HcVital | null {
  const id = r.metadata?.id;
  const origin = r.metadata?.dataOrigin;
  if (!isHcId(id) || typeof origin !== 'string' || origin === '' || !isTime(r.time)) return null;
  const value = kind === 'restingHr' ? r.beatsPerMinute : r.heartRateVariabilityMillis;
  const [lo, hi] = kind === 'restingHr' ? [1, 300] : [1, 200];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < lo || value > hi) return null;
  const v: HcVital = { id, origin, time: r.time, offsetSeconds: offsetOf(r.zoneOffset), value };
  // Only a __DEV__ build ever marks one (a release bundle has __DEV__ false)
  if (__DEV__ && typeof r.metadata?.clientRecordId === 'string' && r.metadata.clientRecordId.startsWith(SAMPLE_RECOVERY_PREFIX)) v.devSample = true;
  return v;
}

async function vitals(recordType: 'RestingHeartRate' | 'HeartRateVariabilityRmssd', kind: 'restingHr' | 'hrv', startIso: string, endIso: string): Promise<HcVital[]> {
  if (!(await usable())) return [];
  const out: HcVital[] = [];
  let pageToken: string | undefined;
  do {
    const res = await readRecords(recordType, {
      timeRangeFilter: { operator: 'between', startTime: startIso, endTime: endIso },
      ascendingOrder: true,
      pageSize: PAGE_SIZE,
      ...(pageToken ? { pageToken } : {}),
    });
    for (const r of res.records) {
      const v = vitalOf(r as RawVital, kind);
      if (v) out.push(v);
      if (out.length >= MAX_VITAL_READS) return out;
    }
    pageToken = res.pageToken || undefined;
  } while (pageToken);
  return out;
}

/** Resting heart rate readings in [startIso, endIso], every app, oldest first. A native error is rethrown. */
export async function restingHrReadings(startIso: string, endIso: string): Promise<HcVital[]> {
  if (fake?.restingHrReadings) return fake.restingHrReadings(startIso, endIso);
  return vitals('RestingHeartRate', 'restingHr', startIso, endIso);
}

/**
 * At most this many HRV readings from one day's window. Zepp writes about one a minute during
 * sleep (docs/health-connect/zepp-observed.md), about 450 a night; a whole day at one a minute is
 * 1,440.
 */
export const MAX_HRV_PER_NIGHT = 1500;
/** HRV pages: one page holds a Zepp night, so a night is about one call. */
const HRV_PAGE_SIZE = 1000;

/**
 * HRV (RMSSD) readings in [startIso, endIso], every app, oldest first. A native error is rethrown.
 *
 * Read a day's window at a time, newest first, each capped on its own: one cap over the whole range,
 * read oldest first, filled up on the oldest two nights of a dense writer and never reached last
 * night (Zepp: one reading a minute overnight).
 */
export async function hrvReadings(startIso: string, endIso: string): Promise<HcVital[]> {
  if (fake?.hrvReadings) return fake.hrvReadings(startIso, endIso);
  if (!(await usable())) return [];
  const start = Date.parse(startIso);
  let end = Date.parse(endIso);
  const days: HcVital[][] = [];
  const seen = new Set<string>();
  while (end > start) {
    const from = Math.max(start, end - DAY_MS);
    const day: HcVital[] = [];
    let pageToken: string | undefined;
    do {
      const res = await readRecords('HeartRateVariabilityRmssd', {
        timeRangeFilter: { operator: 'between', startTime: new Date(from).toISOString(), endTime: new Date(end).toISOString() },
        ascendingOrder: true,
        pageSize: HRV_PAGE_SIZE,
        ...(pageToken ? { pageToken } : {}),
      });
      for (const r of res.records) {
        const v = vitalOf(r as RawVital, 'hrv');
        if (!v || seen.has(v.id)) continue;
        seen.add(v.id);
        day.push(v);
        if (day.length >= MAX_HRV_PER_NIGHT) break;
      }
      pageToken = res.pageToken || undefined;
    } while (pageToken && day.length < MAX_HRV_PER_NIGHT);
    days.push(day);
    end = from;
  }
  return days.reverse().flat();
}

// ── Developer sample readings (__DEV__ only, like the sample nights) ────────────────────────────

const RHR_WRITE = { accessType: 'write', recordType: 'RestingHeartRate' } as const;
/** Sample mornings: 20 steady ones, then 2 raised (so the hint shows on an emulator). */
export const SAMPLE_RECOVERY_BPM = [...Array.from({ length: 20 }, (_, i) => 54 + (i % 3)), 62, 63] as const;

/**
 * Writes the sample resting heart rates (one at 06:30 local on each of the last 22 mornings) into
 * this emulator's Health Connect, asking for the debug-only WRITE_RESTING_HEART_RATE first. Needs a
 * dev prebuild with NOKARU_HC_DEV_WRITE=1. Returns how many were written.
 */
export async function insertSampleRecovery(nowMs: number): Promise<number> {
  devOnly();
  if (!(await usable())) return 0;
  const granted = await requestPermission([RHR_WRITE]);
  if (!holds(granted, RHR_WRITE)) throw new Error('Allow writing resting heart rate in Health Connect first (a dev build with NOKARU_HC_DEV_WRITE=1).');
  const day = 86_400_000;
  const at = new Date(nowMs);
  at.setHours(6, 30, 0, 0);
  if (at.getTime() > nowMs) at.setTime(at.getTime() - day);
  const n = SAMPLE_RECOVERY_BPM.length;
  const records = SAMPLE_RECOVERY_BPM.map((bpm, i) => ({
    recordType: 'RestingHeartRate' as const,
    time: new Date(at.getTime() - (n - 1 - i) * day).toISOString(),
    beatsPerMinute: bpm,
    metadata: { clientRecordId: `${SAMPLE_RECOVERY_PREFIX}${i}` },
  }));
  return (await insertRecords(records as never)).length;
}

/** Deletes the sample readings from Health Connect, by the clientRecordIds insertSampleRecovery set. */
export async function deleteSampleRecovery(): Promise<void> {
  devOnly();
  if (!(await usable())) return;
  await deleteRecordsByUuids('RestingHeartRate', [], SAMPLE_RECOVERY_BPM.map((_, i) => `${SAMPLE_RECOVERY_PREFIX}${i}`));
}

// ── Gym sessions written to Health Connect (docs/contracts/gym.md, "Health Connect: Nokaru writes its gym sessions") ──

const EXERCISE_WRITE = { accessType: 'write', recordType: 'ExerciseSession' } as const;
/** ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING (library constants: STRENGTH_TRAINING = 70). */
export const STRENGTH_TRAINING = 70;
/** Metadata.RECORDING_METHOD_ACTIVELY_RECORDED. */
const ACTIVELY_RECORDED = 1;
/** Device.TYPE_PHONE. */
const DEVICE_PHONE = 2;
/** The record's fixed title: never a routine name or anything the user typed (contract). */
export const GYM_RECORD_TITLE = 'Strength training';

/** True when Nokaru holds WRITE_EXERCISE. False when Health Connect is missing or the check fails. */
export async function hasExerciseWritePermission(): Promise<boolean> {
  if (fake?.hasExerciseWritePermission) return fake.hasExerciseWritePermission();
  try {
    if (!(await usable())) return false;
    return holds(await getGrantedPermissions(), EXERCISE_WRITE);
  } catch {
    return false;
  }
}

/** Health Connect's sheet for WRITE_EXERCISE only (asked when the user turns on the setting, never at startup). */
export async function requestExerciseWritePermission(): Promise<boolean> {
  if (fake?.requestExerciseWritePermission) return fake.requestExerciseWritePermission();
  try {
    if (!(await usable())) return false;
    return holds(await requestPermission([EXERCISE_WRITE]), EXERCISE_WRITE);
  } catch {
    return false;
  }
}

export interface GymRecordWrite {
  /** The session's clientId: the record's clientRecordId. */
  clientId: string;
  /** Exact instants (ISO). Zone offsets stay unset: 4.1.3 always writes them as null. */
  startTime: string;
  endTime: string;
  /** clientRecordVersion: Health Connect ignores a write whose version isn't higher. */
  version: number;
}

/**
 * Inserts or upserts one gym session's ExerciseSessionRecord (by clientRecordId). Throws on any
 * failure (a revoked permission is a SecurityException): the caller logs only the kind.
 */
export async function writeGymRecord(w: GymRecordWrite): Promise<void> {
  if (fake?.writeGymRecord) return fake.writeGymRecord(w);
  if (!(await usable())) throw new Error('HealthConnectUnavailable');
  const record = {
    recordType: 'ExerciseSession',
    exerciseType: STRENGTH_TRAINING,
    title: GYM_RECORD_TITLE,
    startTime: w.startTime,
    endTime: w.endTime,
    metadata: {
      clientRecordId: w.clientId,
      clientRecordVersion: w.version,
      recordingMethod: ACTIVELY_RECORDED,
      device: { type: DEVICE_PHONE },
    },
  };
  await insertRecords([record] as never);
}

/** Deletes gym session records by clientRecordId. Throws on failure, like writeGymRecord. */
export async function deleteGymRecords(clientIds: readonly string[]): Promise<void> {
  if (fake?.deleteGymRecords) return fake.deleteGymRecords(clientIds);
  if (clientIds.length === 0) return;
  if (!(await usable())) throw new Error('HealthConnectUnavailable');
  await deleteRecordsByUuids('ExerciseSession', [], [...clientIds]);
}

// #957: "Save weigh-ins" and "Save water" to Health Connect. Each asks its own write permission only
// when the user turns it on (never at startup), as WRITE_EXERCISE is.
const WEIGHT_RECORD_WRITE = { accessType: 'write', recordType: 'Weight' } as const;
const HYDRATION_WRITE = { accessType: 'write', recordType: 'Hydration' } as const;
/** Metadata.RECORDING_METHOD_MANUAL_ENTRY: the user typed or photographed it. */
const MANUAL_ENTRY = 3;

const hasWrite = async (want: Perm): Promise<boolean> => {
  try {
    if (!(await usable())) return false;
    return holds(await getGrantedPermissions(), want);
  } catch {
    return false;
  }
};
const requestWrite = async (want: typeof WEIGHT_RECORD_WRITE | typeof HYDRATION_WRITE): Promise<boolean> => {
  try {
    if (!(await usable())) return false;
    return holds(await requestPermission([want]), want);
  } catch {
    return false;
  }
};

/** True when Nokaru holds WRITE_WEIGHT. False when Health Connect is missing or the check fails. */
export async function hasWeightWritePermission(): Promise<boolean> {
  if (fake?.hasWeightWritePermission) return fake.hasWeightWritePermission();
  return hasWrite(WEIGHT_RECORD_WRITE);
}
/** Health Connect's sheet for WRITE_WEIGHT only (asked when the user turns on "Save weigh-ins"). */
export async function requestWeightWritePermission(): Promise<boolean> {
  if (fake?.requestWeightWritePermission) return fake.requestWeightWritePermission();
  return requestWrite(WEIGHT_RECORD_WRITE);
}
/** True when Nokaru holds WRITE_HYDRATION. */
export async function hasHydrationWritePermission(): Promise<boolean> {
  if (fake?.hasHydrationWritePermission) return fake.hasHydrationWritePermission();
  return hasWrite(HYDRATION_WRITE);
}
/** Health Connect's sheet for WRITE_HYDRATION only (asked when the user turns on "Save water"). */
export async function requestHydrationWritePermission(): Promise<boolean> {
  if (fake?.requestHydrationWritePermission) return fake.requestHydrationWritePermission();
  return requestWrite(HYDRATION_WRITE);
}

export interface WeightRecordWrite {
  /** The weigh-in's clientId: the record's clientRecordId. */
  clientId: string;
  /** The exact instant (ISO). */
  time: string;
  kg: number;
  version: number;
}

/** Inserts or upserts one weigh-in's WeightRecord (by clientRecordId). Throws on any failure. */
export async function writeWeightRecord(w: WeightRecordWrite): Promise<void> {
  if (fake?.writeWeightRecord) return fake.writeWeightRecord(w);
  if (!(await usable())) throw new Error('HealthConnectUnavailable');
  const record = {
    recordType: 'Weight',
    time: w.time,
    weight: { unit: 'kilograms', value: w.kg },
    metadata: { clientRecordId: w.clientId, clientRecordVersion: w.version, recordingMethod: MANUAL_ENTRY, device: { type: DEVICE_PHONE } },
  };
  await insertRecords([record] as never);
}

export interface HydrationRecordWrite {
  /** The drink's clientId: the record's clientRecordId. */
  clientId: string;
  /** When it was logged (ISO). Health Connect wants an interval: it ends one second later. */
  time: string;
  ml: number;
  version: number;
}

/** Inserts or upserts one drink's HydrationRecord (by clientRecordId). Throws on any failure. */
export async function writeHydrationRecord(w: HydrationRecordWrite): Promise<void> {
  if (fake?.writeHydrationRecord) return fake.writeHydrationRecord(w);
  if (!(await usable())) throw new Error('HealthConnectUnavailable');
  const start = Date.parse(w.time);
  const record = {
    recordType: 'Hydration',
    startTime: new Date(start).toISOString(),
    endTime: new Date(start + 1000).toISOString(),
    volume: { unit: 'milliliters', value: w.ml },
    metadata: { clientRecordId: w.clientId, clientRecordVersion: w.version, recordingMethod: MANUAL_ENTRY, device: { type: DEVICE_PHONE } },
  };
  await insertRecords([record] as never);
}

/** Deletes weigh-in or drink records Nokaru wrote, by clientRecordId. Throws on failure. */
export async function deleteOwnRecords(type: 'Weight' | 'Hydration', clientIds: readonly string[]): Promise<void> {
  if (fake?.deleteOwnRecords) return fake.deleteOwnRecords(type, clientIds);
  if (clientIds.length === 0) return;
  if (!(await usable())) throw new Error('HealthConnectUnavailable');
  await deleteRecordsByUuids(type, [], [...clientIds]);
}
