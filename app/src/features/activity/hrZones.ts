/**
 * Heart-rate bands after a cardio workout (docs/reference/heart-rate-zones.md, option Z1): time spent
 * light, moderate and vigorous, as a share of the maximum heart rate (AHA: moderate about 50–70%,
 * vigorous 70% and over). An estimate, said so on screen.
 *
 * - The maximum is the user's own (kept on this phone, 120–220 bpm), else estimated from the birth
 *   date with Tanaka (208 − 0.7 × age). Neither is ever sent anywhere.
 * - Bands only when the samples are dense enough (strength-hr.md): no gap over a minute counts, and
 *   the counted time covers at least 80% of the workout. Otherwise nothing is shown.
 * - Nothing is stored: the bands are computed from Health Connect's samples when a summary opens.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import type { HrSample } from '@/features/health/hc';

import type { ActivityType } from './timer';

/** The kinds that get bands: walking, running and machine or road cardio (not swim, yoga or other). */
export const ZONE_TYPES: readonly ActivityType[] = ['walk', 'run', 'ride', 'hike', 'elliptical', 'row'];

export const MAX_HR_MIN = 120;
export const MAX_HR_MAX = 220;
/** A gap between samples longer than this isn't counted (strength-hr.md: one a minute is enough). */
export const MAX_GAP_MS = 60_000;
/** The counted time must cover at least this share of the workout. */
export const MIN_COVERAGE = 0.8;

export interface ZoneMinutes {
  light: number;
  moderate: number;
  vigorous: number;
}

/** Whole years from `birthDate` to `today` (both YYYY-MM-DD), or null when either isn't a date. */
export function ageOn(birthDate: string | null | undefined, today: string): number | null {
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate ?? '');
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!b || !t) return null;
  let age = +t[1] - +b[1];
  if (+t[2] < +b[2] || (+t[2] === +b[2] && +t[3] < +b[3])) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

/** Tanaka's estimate (208 − 0.7 × age), whole bpm, or null without an age. */
export const estimatedMaxHr = (age: number | null): number | null => (age == null ? null : Math.round(208 - 0.7 * age));

/** A typed maximum, or null when it isn't a whole number from 120 to 220. */
export function parseMaxHr(text: string): number | null {
  const s = text.trim();
  if (!/^\d{3}$/.test(s)) return null;
  const n = Number(s);
  return n >= MAX_HR_MIN && n <= MAX_HR_MAX ? n : null;
}

/**
 * Minutes in each band over [startMs, endMs]: each sample's value holds until the next sample (or the
 * end), a stretch longer than MAX_GAP_MS isn't counted, and null when the counted time is under
 * MIN_COVERAGE of the workout. Minutes are rounded to whole.
 */
export function zoneMinutes(samples: readonly HrSample[], maxHr: number, startMs: number, endMs: number): ZoneMinutes | null {
  const total = endMs - startMs;
  if (!(total > 0) || !(maxHr > 0)) return null;
  const inWindow = samples.filter((s) => s.at >= startMs && s.at <= endMs && s.bpm >= 20 && s.bpm <= 250).sort((a, b) => a.at - b.at);
  const ms = { light: 0, moderate: 0, vigorous: 0 };
  let counted = 0;
  for (let i = 0; i < inWindow.length; i++) {
    const s = inWindow[i]!;
    const until = i + 1 < inWindow.length ? inWindow[i + 1]!.at : endMs;
    const span = until - s.at;
    if (span <= 0 || span > MAX_GAP_MS) continue;
    const share = s.bpm / maxHr;
    ms[share < 0.5 ? 'light' : share < 0.7 ? 'moderate' : 'vigorous'] += span;
    counted += span;
  }
  if (counted < MIN_COVERAGE * total) return null;
  const min = (x: number) => Math.round(x / 60_000);
  return { light: min(ms.light), moderate: min(ms.moderate), vigorous: min(ms.vigorous) };
}

// --- The user's own maximum, on this phone only ---

export const MAX_HR_KEY = 'hr.maxHr';

function read(): number | null {
  try {
    const raw = Storage.getItemSync(MAX_HR_KEY);
    return raw == null ? null : parseMaxHr(raw);
  } catch {
    return null;
  }
}

const maxHrStore = create<{ max: number | null }>()(() => ({ max: read() }));

/** The user's maximum, or null to estimate it from the age. Kept on this phone; never sent. */
export const useOwnMaxHr = (): number | null => maxHrStore((s) => s.max);
export const ownMaxHr = (): number | null => maxHrStore.getState().max;

/** Sets (or with null clears) the user's maximum. Values outside 120–220 are refused (false). */
export function setOwnMaxHr(max: number | null): boolean {
  if (max != null && (max < MAX_HR_MIN || max > MAX_HR_MAX || !Number.isInteger(max))) return false;
  try {
    if (max == null) Storage.removeItemSync(MAX_HR_KEY);
    else Storage.setItemSync(MAX_HR_KEY, String(max));
  } catch {
    // A storage failure only loses it for the next launch
  }
  maxHrStore.setState({ max });
  return true;
}

/** Sign-out and every wipe (healthState.clearHealthConnection): the next account never inherits it. */
export function clearOwnMaxHr(): void {
  try {
    Storage.removeItemSync(MAX_HR_KEY);
  } catch {
    // Gone from this run either way
  }
  maxHrStore.setState({ max: null });
}

/** Tests: re-read the stored maximum. */
export const resetOwnMaxHrCache = (): void => maxHrStore.setState({ max: read() });
