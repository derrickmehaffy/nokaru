/**
 * GPS distance maths (design 2026-12-01-gps-distance §2): the TypeScript twin of the native
 * `WorkoutDistance` (modules/nokaru-rest-countdown, Kotlin). Both are pure and pinned by the same
 * cases, so the rules are tested in JS and on the JVM. The native one runs on the phone; this one
 * documents and tests the rules, and the screen uses its formatting.
 *
 * A fix is a position the platform reported. Only the service ever holds one, in memory: JS sees
 * totals and an accuracy state, never a coordinate (Security §11.3).
 */
import { formatMeasure } from '@nokaru/shared';

import { showBothUnits } from '@/features/preferences/prefs';

import type { ActivityType } from '../timer';

/** The outdoor types that can track distance with GPS (§Scope). */
export const GPS_TYPES = ['walk', 'run', 'ride', 'hike'] as const satisfies readonly ActivityType[];
export type GpsType = (typeof GPS_TYPES)[number];
export const isGpsType = (t: ActivityType): t is GpsType => (GPS_TYPES as readonly string[]).includes(t);

/** Accepted accuracy, metres: precise location, or approximate only (§4, degraded). */
export const MAX_ACCURACY_PRECISE_M = 20;
export const MAX_ACCURACY_APPROX_M = 200;
/** The fastest a segment may be, m/s: a faster one is a jump, never distance. */
export const MAX_SPEED_FOOT = 12;
export const MAX_SPEED_RIDE = 25;
/** The contract's cap on `distanceM` (activity.md §1). */
export const MAX_DISTANCE_M = 1_000_000;
/** Live pace uses about this much recent moving time. */
export const PACE_WINDOW_MS = 60_000;

export interface Fix {
  lat: number;
  lng: number;
  /** Horizontal accuracy, metres (68%). */
  accuracyM: number;
  timeMs: number;
}

export interface DistanceState {
  /** The last accepted fix: the anchor the next segment is measured from. null after a pause. */
  anchor: Fix | null;
  totalM: number;
}

export const EMPTY: DistanceState = { anchor: null, totalM: 0 };

const R = 6_371_008.8; // mean Earth radius, metres
const rad = (d: number) => (d * Math.PI) / 180;

/** The great-circle distance between two fixes, metres. */
export function haversineM(a: Pick<Fix, 'lat' | 'lng'>, b: Pick<Fix, 'lat' | 'lng'>): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type FixResult = 'first' | 'added' | 'inaccurate' | 'still' | 'jump' | 'stale';

/**
 * One fix in. Rules (§2):
 * - inaccurate (over 20 m, or 200 m with approximate location only): ignored;
 * - the first good fix (or the first after a pause) anchors a fresh segment and adds nothing;
 * - a segment shorter than both fixes' accuracy together is standing-still noise: nothing added, the
 *   anchor stays (so a slow walk still counts once it leaves the noise);
 * - a segment faster than the type's cap is a jump: nothing added, the anchor stays;
 * - otherwise the segment is added and the fix becomes the anchor.
 */
export function addFix(s: DistanceState, fix: Fix, type: GpsType, approximate: boolean): { state: DistanceState; result: FixResult } {
  const maxAcc = approximate ? MAX_ACCURACY_APPROX_M : MAX_ACCURACY_PRECISE_M;
  if (!(fix.accuracyM >= 0) || fix.accuracyM > maxAcc || !Number.isFinite(fix.lat) || !Number.isFinite(fix.lng)) return { state: s, result: 'inaccurate' };
  const a = s.anchor;
  if (!a) return { state: { ...s, anchor: fix }, result: 'first' };
  const dt = (fix.timeMs - a.timeMs) / 1000;
  if (!(dt > 0)) return { state: s, result: 'stale' };
  const d = haversineM(a, fix);
  if (d < a.accuracyM + fix.accuracyM) return { state: s, result: 'still' };
  if (d / dt > (type === 'ride' ? MAX_SPEED_RIDE : MAX_SPEED_FOOT)) return { state: s, result: 'jump' };
  return { state: { anchor: fix, totalM: Math.min(MAX_DISTANCE_M, s.totalM + d) }, result: 'added' };
}

/** A pause (or a restart): the next fix starts a fresh segment, so the gap is never counted. */
export const breakSegment = (s: DistanceState): DistanceState => ({ ...s, anchor: null });

/** Metres to 0.1, as `distanceM` is stored. */
export const roundedM = (m: number): number => Math.round(Math.min(MAX_DISTANCE_M, Math.max(0, m)) * 10) / 10;

/** A sample of the running total for live pace: totals and time only, never a position. */
export interface TotalSample {
  timeMs: number;
  totalM: number;
}

/** Keeps the samples of the last ~60 s (one older one too, so the window is full). */
export function pushSample(samples: TotalSample[], s: TotalSample): TotalSample[] {
  const out = [...samples, s];
  while (out.length > 2 && s.timeMs - out[1].timeMs >= PACE_WINDOW_MS) out.shift();
  return out;
}

/** Metres per second over the window, or null with too little to go on (under 10 s or 10 m). */
export function recentSpeed(samples: TotalSample[]): number | null {
  if (samples.length < 2) return null;
  const a = samples[0];
  const b = samples[samples.length - 1];
  const dt = (b.timeMs - a.timeMs) / 1000;
  const dm = b.totalM - a.totalM;
  if (dt < 10 || dm < 10) return null;
  return dm / dt;
}

const M_PER_MI = 1609.344;

/**
 * "1.84 mi" / "2.96 km" (the shared module, preferences.md §3); with Show both "1.84 mi (2.96 km)".
 * Show both defaults to the synced preference at the time of the call.
 */
export function distanceText(m: number, units: 'imperial' | 'metric', showBoth: boolean = showBothUnits()): string {
  return formatMeasure('distance', m, { units, showBoth });
}

/**
 * Pace for walk, run and hike ("9:12 /mi"), speed for ride ("14.2 mph"). Null without a speed, or a
 * pace slower than 60 min per unit (standing about, not moving).
 */
export function paceText(mps: number | null, type: GpsType, units: 'imperial' | 'metric'): string | null {
  if (mps == null || !(mps > 0)) return null;
  const unitM = units === 'metric' ? 1000 : M_PER_MI;
  if (type === 'ride') {
    const perHour = (mps * 3600) / unitM;
    return `${perHour.toFixed(1)} ${units === 'metric' ? 'km/h' : 'mph'}`;
  }
  const secPer = unitM / mps;
  if (secPer >= 3600) return null;
  const total = Math.round(secPer);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} ${units === 'metric' ? '/km' : '/mi'}`;
}
