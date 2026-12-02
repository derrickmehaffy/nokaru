/**
 * The recovery hint's rules (P11, design 2026-12-02-p11-recovery-hint §1–§2, from brief 03 §3).
 * Pure: no Health Connect, no storage, no clock. Design choices from published baseline methods,
 * not validated cut-offs; the PM accepted brief 03's numbers on 2026-12-02 (the owner may change
 * them). Never logged.
 *
 * - **One value per night, per type, from one app:** the night's minimum resting heart rate (bpm),
 *   and the night's mean ln(RMSSD) for HRV.
 * - **Resting HR:** above usual when ≥ mean + max(1 SD, 4 bpm) on 2 of the last 3 nights, or last
 *   night ≥ mean + max(2 SD, 7 bpm). Usual: the previous 30 nights before those 3, at least 14.
 * - **HRV:** below usual when the 7-night mean (≥ 3 valid nights) < mean − max(1 SD, 0.1). Usual: up to 60
 *   nights before those 7, at least 14.
 * - Only nights from the app last night came from count, so a new app starts learning again.
 * - **Medication mode** skips the resting-HR rules (GLP-1 medicines raise resting HR).
 */
import { isOwnPackage } from '../ownPackage';
import { wakeDateOf } from '../sleep/nights';

export interface HrNight {
  /** The wake-up date, `YYYY-MM-DD`. */
  localDate: string;
  restingBpm: number | null;
  restingOrigin: string | null;
  /** The night's mean ln(RMSSD ms). */
  hrvLn: number | null;
  hrvOrigin: string | null;
}

export type RecoveryHint =
  | { show: false; why: 'off' | 'noPermission' | 'noData' | 'learning' | 'usual' }
  | { show: true; signal: 'restingHr' | 'hrv' | 'both'; nights: 'sustained' | 'lastNight'; origin: string };

export const MIN_BASELINE_NIGHTS = 14;
/** HRV's floor below usual, in ln(RMSSD): about a 10% drop, so a near-constant source never fires on a tiny one (QA 2 on #493). */
export const HRV_FLOOR_LN = 0.1;
export const RESTING_BASELINE_NIGHTS = 30;
export const HRV_BASELINE_NIGHTS = 60;
export const HRV_WINDOW_NIGHTS = 7;
export const HRV_MIN_WINDOW_NIGHTS = 3;
/** How many nights are kept: the HRV window and its baseline. */
export const KEEP_NIGHTS = HRV_WINDOW_NIGHTS + HRV_BASELINE_NIGHTS;

const DAY_MS = 86_400_000;
export const minusDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
/** The sample standard deviation (0 for fewer than 2 values). */
const sd = (xs: readonly number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};

/** One reading, as the night rules need it. */
export interface Reading {
  time: string;
  offsetSeconds: number | null;
  origin: string;
  value: number;
  devSample?: true;
}

/** A stored sleep night's span, to tie a reading to the night it was taken in. */
export interface SleepSpan {
  localDate: string;
  startMs: number;
  endMs: number;
}

/** Up to this long after waking, a reading still belongs to that night (a resting HR written at wake). */
const AFTER_WAKE_MS = 3 * 3600_000;

/**
 * The night a reading belongs to: the sleep night it falls in (bed to 3 h after waking) when sleep
 * is stored, else the wake-up date of its own local time (18:00 rolls over, as for sleep).
 */
export function nightOfReading(r: Pick<Reading, 'time' | 'offsetSeconds'>, tz: string, sleep: readonly SleepSpan[] = []): string {
  const ms = Date.parse(r.time);
  const inSleep = sleep.find((s) => ms >= s.startMs && ms <= s.endMs + AFTER_WAKE_MS);
  return inSleep ? inSleep.localDate : wakeDateOf(r.time, r.offsetSeconds, tz);
}

/**
 * The app a type is taken from: the one with the most readings, others' and Nokaru's own excluded
 * (a dev sample counts). A tie keeps the current app, else the first by name. Null when none.
 */
export function pickOrigin(readings: readonly Reading[], current: string | null): string | null {
  const counts = new Map<string, number>();
  for (const r of readings) {
    if (isOwnPackage(r.origin) && !r.devSample) continue;
    counts.set(r.origin, (counts.get(r.origin) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  const top = Math.max(...counts.values());
  const best = [...counts.entries()].filter(([, n]) => n === top).map(([o]) => o).sort();
  return current && best.includes(current) ? current : best[0];
}

/** Each night's value from one app: the minimum (resting HR) or the mean ln(RMSSD) (HRV). */
export function nightValues(readings: readonly Reading[], origin: string, kind: 'restingHr' | 'hrv', tz: string, sleep: readonly SleepSpan[] = []): Map<string, number> {
  const by = new Map<string, number[]>();
  for (const r of readings) {
    if (r.origin !== origin) continue;
    const date = nightOfReading(r, tz, sleep);
    by.set(date, [...(by.get(date) ?? []), kind === 'hrv' ? Math.log(r.value) : r.value]);
  }
  return new Map([...by.entries()].map(([d, vs]) => [d, kind === 'hrv' ? mean(vs) : Math.min(...vs)]));
}

type Fired = { fired: false; enough: boolean } | { fired: true; nights: 'sustained' | 'lastNight' };

function restingRule(byDate: Map<string, HrNight>, today: string, origin: string): Fired {
  const at = (d: string) => {
    const n = byDate.get(d);
    return n && n.restingOrigin === origin && n.restingBpm != null ? n.restingBpm : null;
  };
  const base: number[] = [];
  for (let i = 3; i < 3 + RESTING_BASELINE_NIGHTS; i++) {
    const v = at(minusDays(today, i));
    if (v != null) base.push(v);
  }
  if (base.length < MIN_BASELINE_NIGHTS) return { fired: false, enough: false };
  const m = mean(base);
  const s = sd(base);
  const recent = [0, 1, 2].map((i) => at(minusDays(today, i)));
  const last = recent[0];
  const sustained = recent.filter((v) => v != null && v >= m + Math.max(s, 4)).length >= 2;
  const oneNight = last != null && last >= m + Math.max(2 * s, 7);
  if (sustained) return { fired: true, nights: 'sustained' };
  if (oneNight) return { fired: true, nights: 'lastNight' };
  return { fired: false, enough: true };
}

function hrvRule(byDate: Map<string, HrNight>, today: string, origin: string): Fired {
  const at = (d: string) => {
    const n = byDate.get(d);
    return n && n.hrvOrigin === origin && n.hrvLn != null ? n.hrvLn : null;
  };
  const window: number[] = [];
  for (let i = 0; i < HRV_WINDOW_NIGHTS; i++) {
    const v = at(minusDays(today, i));
    if (v != null) window.push(v);
  }
  const base: number[] = [];
  for (let i = HRV_WINDOW_NIGHTS; i < HRV_WINDOW_NIGHTS + HRV_BASELINE_NIGHTS; i++) {
    const v = at(minusDays(today, i));
    if (v != null) base.push(v);
  }
  if (base.length < MIN_BASELINE_NIGHTS || window.length < HRV_MIN_WINDOW_NIGHTS) return { fired: false, enough: false };
  return mean(window) < mean(base) - Math.max(sd(base), HRV_FLOOR_LN) ? { fired: true, nights: 'sustained' } : { fired: false, enough: true };
}

/**
 * Today's hint from the stored nights (`today` is the wake-up date). Nothing without a value for
 * last night; "learning" until a type has 14 usual nights from last night's app.
 */
export function recoveryHintFor(nights: readonly HrNight[], today: string, opts: { medicationMode: boolean }): RecoveryHint {
  const byDate = new Map(nights.map((n) => [n.localDate, n]));
  const last = byDate.get(today);
  const restingOrigin = !opts.medicationMode && last?.restingBpm != null ? last.restingOrigin : null;
  const hrvOrigin = last?.hrvLn != null ? last.hrvOrigin : null;
  if (!restingOrigin && !hrvOrigin) return { show: false, why: 'noData' };
  const r = restingOrigin ? restingRule(byDate, today, restingOrigin) : null;
  const h = hrvOrigin ? hrvRule(byDate, today, hrvOrigin) : null;
  const rFired = r?.fired === true;
  const hFired = h?.fired === true;
  if (rFired || hFired) {
    const signal = rFired && hFired ? 'both' : rFired ? 'restingHr' : 'hrv';
    const nights = rFired && r.fired && r.nights === 'lastNight' && !hFired ? 'lastNight' : 'sustained';
    return { show: true, signal, nights, origin: (rFired ? restingOrigin : hrvOrigin) as string };
  }
  const anyEnough = (r && !r.fired && r.enough) || (h && !h.fired && h.enough);
  return { show: false, why: anyEnough ? 'usual' : 'learning' };
}

/**
 * How many usual nights the rules have from the current app (Settings' "Learning: N of 14"): the
 * nights the resting-HR baseline counts (before the last 3), or HRV's (before the last 7).
 */
export function learnedNights(nights: readonly HrNight[], today: string): number {
  const byDate = new Map(nights.map((n) => [n.localDate, n]));
  const recent = [0, 1, 2].map((i) => byDate.get(minusDays(today, i))).find((n) => n?.restingBpm != null || n?.hrvLn != null);
  if (!recent) return 0;
  const resting = recent.restingBpm != null ? recent.restingOrigin : null;
  const hrv = recent.hrvLn != null ? recent.hrvOrigin : null;
  let r = 0;
  let h = 0;
  for (let i = 3; i < 3 + RESTING_BASELINE_NIGHTS; i++) {
    const x = byDate.get(minusDays(today, i));
    if (resting && x?.restingBpm != null && x.restingOrigin === resting) r++;
  }
  for (let i = HRV_WINDOW_NIGHTS; i < HRV_WINDOW_NIGHTS + HRV_BASELINE_NIGHTS; i++) {
    const x = byDate.get(minusDays(today, i));
    if (hrv && x?.hrvLn != null && x.hrvOrigin === hrv) h++;
  }
  return Math.max(r, h);
}
