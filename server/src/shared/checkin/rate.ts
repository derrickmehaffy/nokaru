import { dailyWeighIns } from '../trend';
import { lbToKg } from '../units';
import { CHECKIN_CONSTANTS as C, roundDp } from './constants';

/** A weigh-in as stored (`weightKg`) or as entered (`value` in `unit`). */
/** `measuredAt` and `manual` pick the day's weigh-in as the trend does (`dailyWeighIns`). */
type DayPick = { measuredAt?: string; manual?: boolean };
export type RateWeighIn = ({ localDate: string; weightKg: number } | { localDate: string; value: number; unit: 'kg' | 'lb' }) & DayPick;

export type LossRateInput = {
  /** Tracking day 1, YYYY-MM-DD. */
  startDate: string;
  /** The check-in date, YYYY-MM-DD. */
  asOf: string;
  weighIns: RateWeighIn[];
};

/** The window: tracking days `fromDay`–`toDay` (inclusive), and the same as dates. */
export type RateWindow = { fromDay: number; toDay: number; from: string; to: string };

export type LossRateOk = {
  status: 'ok';
  window: RateWindow;
  /** Distinct weigh-in days in each window week, oldest first. */
  weighInsPerWeek: number[];
  /** Weigh-ins in the window (one per date). */
  n: number;
  meanKg: number;
  slopeKgPerDay: number;
  /** Positive for loss. */
  lossKgPerWeek: number;
  /** Positive for loss: `lossKgPerWeek ÷ meanKg × 100` (A5). */
  lossPctPerWeek: number;
};

export type LossRateResult =
  | { status: 'tooEarly'; completeWeeks: number }
  | {
      status: 'notEnoughData';
      window: RateWindow;
      weighInsPerWeek: number[];
      /** The tracking weeks (week 1 is days 1–7) with too few weigh-in days. */
      short: Array<{ week: number; weighIns: number }>;
    }
  | LossRateOk;

const DAY_MS = 86_400_000;

/** Whole UTC days since the epoch for a YYYY-MM-DD date (no time zone involved). */
const epochDay = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
};

/** The YYYY-MM-DD date of an epoch day. */
const dateOfEpochDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The tracking day of `date`: `startDate` is day 1. */
export const trackingDay = (startDate: string, date: string): number => epochDay(date) - epochDay(startDate) + 1;

/** The YYYY-MM-DD date of tracking day `day`. */
export const dateOfTrackingDay = (startDate: string, day: number): string => dateOfEpochDay(epochDay(startDate) + day - 1);

/** Complete tracking weeks before the check-in day: `floor((asOfDay − 1) / 7)` (A3). */
export const completeWeeksAt = (asOfDay: number): number => Math.floor((asOfDay - 1) / 7);

/** A6: lb entries become kg with `lbToKg` (3 dp, what's stored) before any maths. */
const kgOf = (w: RateWeighIn): number =>
  'weightKg' in w ? w.weightKg : w.unit === 'lb' ? lbToKg(w.value) : w.value;

/**
 * The loss rate over the last 3 complete tracking weeks, **unrounded** (thresholds compare these;
 * {@link lossRate} is the rounded view the check-in shows and the vectors record).
 *
 * 1. A6: every weigh-in is converted to kg first; A1: one per date, the same pick as the trend
 *    (`dailyWeighIns`: a manual entry beats imports, then the earliest of the day).
 * 2. A3: weeks count from `startDate`. Fewer than 4 complete weeks → `tooEarly`.
 * 3. A2: the window is the last 3 complete weeks, so the check-in day's own weigh-in isn't in it
 *    (days 8–28 at day 29, then rolling by a week). Three whole weeks hold one of each weekday.
 * 4. A4: **each** window week needs at least 4 distinct weigh-in days, or → `notEnoughData` with
 *    the short weeks.
 * 5. Ordinary least squares of kg on tracking day; `lossKgPerWeek = −slope × 7`, and A5:
 *    `lossPctPerWeek = lossKgPerWeek ÷ the window's mean weigh-in × 100`.
 */
export function lossRateExact(input: LossRateInput): LossRateResult {
  const asOfDay = trackingDay(input.startDate, input.asOf);
  const completeWeeks = completeWeeksAt(asOfDay);
  if (completeWeeks < C.rateWindowWeeks + 1) return { status: 'tooEarly', completeWeeks };

  const toDay = completeWeeks * 7;
  const fromDay = toDay - C.rateWindowWeeks * 7 + 1;
  const window: RateWindow = {
    fromDay,
    toDay,
    from: dateOfTrackingDay(input.startDate, fromDay),
    to: dateOfTrackingDay(input.startDate, toDay),
  };

  // A1: one weigh-in per tracking day, picked as the trend picks it
  const byDay = new Map<number, number>();
  const daily = dailyWeighIns(input.weighIns.map((w) => ({ localDate: w.localDate, weightKg: kgOf(w), measuredAt: w.measuredAt, manual: w.manual })));
  for (const w of daily) {
    const day = trackingDay(input.startDate, w.localDate);
    if (day >= fromDay && day <= toDay) byDay.set(day, w.weightKg);
  }

  const weighInsPerWeek = Array.from({ length: C.rateWindowWeeks }, () => 0);
  for (const day of byDay.keys()) weighInsPerWeek[Math.floor((day - fromDay) / 7)] += 1;

  const short = weighInsPerWeek
    .map((weighIns, i) => ({ week: (fromDay - 1) / 7 + 1 + i, weighIns }))
    .filter((w) => w.weighIns < C.minWeighInsPerWeek);
  if (short.length > 0) return { status: 'notEnoughData', window, weighInsPerWeek, short };

  const points = [...byDay.entries()];
  const n = points.length;
  const meanX = points.reduce((s, [x]) => s + x, 0) / n;
  const meanKg = points.reduce((s, [, y]) => s + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const [x, y] of points) {
    sxy += (x - meanX) * (y - meanKg);
    sxx += (x - meanX) ** 2;
  }
  const slopeKgPerDay = sxy / sxx;
  const lossKgPerWeek = -slopeKgPerDay * 7;
  const lossPctPerWeek = (lossKgPerWeek / meanKg) * 100;
  return { status: 'ok', window, weighInsPerWeek, n, meanKg, slopeKgPerDay, lossKgPerWeek, lossPctPerWeek };
}

/**
 * {@link lossRateExact}, with the numbers rounded for display: `meanKg`, `lossKgPerWeek` and
 * `lossPctPerWeek` to 3 dp, `slopeKgPerDay` to 5 dp. Pass the **exact** result to
 * `checkInDecision`: thresholds compare unrounded values (A5).
 */
export function lossRate(input: LossRateInput): LossRateResult {
  const r = lossRateExact(input);
  if (r.status !== 'ok') return r;
  return {
    ...r,
    meanKg: roundDp(r.meanKg, 3),
    slopeKgPerDay: roundDp(r.slopeKgPerDay, 5),
    lossKgPerWeek: roundDp(r.lossKgPerWeek, 3),
    lossPctPerWeek: roundDp(r.lossPctPerWeek, 3),
  };
}
