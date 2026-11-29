/**
 * A gym's weekly hours (brief §1.6) and today's chip. The model is the contract's
 * `WeeklyHours` (@nokaru/shared), in the gym's local wall-clock `HH:MM`:
 *  - a day that's absent is unknown, `[]` is closed, and the whole field may be null;
 *  - up to 3 intervals a day, in order and not overlapping; `close` may be `24:00`;
 *  - hours past midnight are two intervals: today's `open–24:00` and tomorrow's
 *    `00:00–close`, which this module splits and joins.
 *
 * The chip reads the device's clock in the device's zone, which is assumed to be the
 * gym's (true whenever the user is near it, travel included; brief §6.4). Minutes left
 * are real minutes, so a DST change on the night is counted right. Derived, never stored.
 */
import type { WeeklyHours } from '@nokaru/shared';

import { gfmt, gymsCopy } from './copy';

export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type Interval = { open: string; close: string };
export type DayState = 'hours' | 'closed' | 'unknown';
type Hours = NonNullable<WeeklyHours>;

/** ISO order: Monday first. */
export const DAYS: readonly DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const WEEKDAYS: readonly DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri'];
/** Date#getDay() (Sunday = 0) to a day key. */
const BY_JS_DAY: readonly DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export const MAX_INTERVALS = 3;
/** A new day's first interval (the brief's own example, 6:00 am – 10:00 pm). */
const FIRST_INTERVAL: Interval = { open: '06:00', close: '22:00' };
const DAY_MIN = 24 * 60;
/** The last time an interval can open (a new one is clamped so it still has 15 minutes). */
const LAST_OPEN = DAY_MIN - 15;

export const toMinutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const pad = (n: number) => String(n).padStart(2, '0');
export const fromMinutes = (m: number): string => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/** 00:00, 00:15 … 23:45, 24:00: the time steppers' values. */
export const TIME_STEPS: readonly string[] = Array.from({ length: DAY_MIN / 15 + 1 }, (_, i) => fromMinutes(i * 15));

export const nextDay = (d: DayKey): DayKey => DAYS[(DAYS.indexOf(d) + 1) % 7];

export function dayState(h: WeeklyHours | null, d: DayKey): DayState {
  const day = h?.[d];
  if (!day) return 'unknown';
  return day.length === 0 ? 'closed' : 'hours';
}

/** With no day left, the whole field is null ("no hours at all"). */
function tidy(h: Hours): WeeklyHours | null {
  return Object.keys(h).length === 0 ? null : h;
}

export function setDayState(h: WeeklyHours | null, d: DayKey, s: DayState): WeeklyHours | null {
  const next: Hours = { ...(h ?? {}) };
  if (s === 'unknown') delete next[d];
  else if (s === 'closed') next[d] = [];
  else if (!next[d] || next[d]!.length === 0) next[d] = [{ ...FIRST_INTERVAL }];
  return tidy(next);
}

/** A new interval is this long, at most. */
const NEW_MIN = 240;

/**
 * Where one more interval goes, or null when there's no room (3 already, or no free time):
 *  - after the last one: its close + 1 h, lasting 4 h, clamped to 24:00;
 *  - when the last one runs (nearly) to midnight, in the first free time before an
 *    interval instead, ending where that one opens and lasting up to 4 h. It goes in the
 *    list before that interval, so a past-midnight interval stays the day's last and keeps
 *    its toggle. Never 23:45–24:00 after a day that already runs to midnight.
 */
export function nextInterval(day: Interval[]): { index: number; interval: Interval } | null {
  if (day.length >= MAX_INTERVALS) return null;
  const last = day[day.length - 1];
  if (!last) return { index: 0, interval: { ...FIRST_INTERVAL } };
  const after = toMinutes(last.close) + 60;
  if (after <= LAST_OPEN) {
    return { index: day.length, interval: { open: fromMinutes(after), close: fromMinutes(Math.min(after + NEW_MIN, DAY_MIN)) } };
  }
  const sorted = day.map((iv, index) => ({ iv, index })).sort((a, b) => toMinutes(a.iv.open) - toMinutes(b.iv.open));
  let free = 0;
  for (const { iv, index } of sorted) {
    const start = toMinutes(iv.open);
    if (start - free >= 15) {
      return { index, interval: { open: fromMinutes(Math.max(free, start - NEW_MIN)), close: iv.open } };
    }
    free = Math.max(free, toMinutes(iv.close));
  }
  return null;
}

/** The day with one more interval (see nextInterval); unchanged when there's no room. */
export function addInterval(day: Interval[]): Interval[] {
  const next = nextInterval(day);
  if (!next) return day;
  return [...day.slice(0, next.index), next.interval, ...day.slice(next.index)];
}

export function set24h(h: WeeklyHours | null, d: DayKey): Hours {
  return { ...(h ?? {}), [d]: [{ open: '00:00', close: '24:00' }] };
}

/**
 * Whether interval `i` of `d` is the first half of hours past midnight: the day's last
 * interval runs to 24:00 and tomorrow starts at 00:00. (The toggle's "on".)
 */
export function isPastMidnight(h: WeeklyHours | null, d: DayKey, i: number): boolean {
  const day = h?.[d];
  const iv = day?.[i];
  const first = h?.[nextDay(d)]?.[0];
  return !!iv && i === day!.length - 1 && iv.close === '24:00' && iv.open !== '00:00' && first?.open === '00:00' && first.close !== '24:00';
}

/**
 * "Open past midnight": interval `i` becomes today's open–24:00 and tomorrow gets
 * 00:00–close, before its own intervals. Refused when tomorrow would have a 4th.
 */
export function openPastMidnight(
  h: WeeklyHours,
  d: DayKey,
  i: number,
): { ok: true; hours: WeeklyHours } | { ok: false; error: 'tooMany' } {
  const day = h[d] ?? [];
  const iv = day[i];
  if (!iv || iv.close === '24:00') return { ok: true, hours: h };
  const t = nextDay(d);
  const tomorrow = h[t] ?? [];
  if (tomorrow.length >= MAX_INTERVALS) return { ok: false, error: 'tooMany' };
  const today = day.map((x, n) => (n === i ? { open: x.open, close: '24:00' } : x));
  return { ok: true, hours: { ...h, [d]: today, [t]: [{ open: '00:00', close: iv.close }, ...tomorrow] } };
}

/** The toggle turned off: today's last interval closes where tomorrow's early part did. */
export function mergePastMidnight(h: WeeklyHours, d: DayKey): WeeklyHours {
  const day = h[d] ?? [];
  if (!isPastMidnight(h, d, day.length - 1)) return h;
  const t = nextDay(d);
  const [early, ...rest] = h[t]!;
  const next: Hours = { ...h, [d]: day.map((x, n) => (n === day.length - 1 ? { open: x.open, close: early.close } : x)) };
  if (rest.length > 0) next[t] = rest;
  else delete next[t];
  return next;
}

export const prevDay = (d: DayKey): DayKey => DAYS[(DAYS.indexOf(d) + 6) % 7];
const copyIv = (x: Interval): Interval => ({ open: x.open, close: x.close });

/** The early part of yesterday's hours past midnight, at the start of `d`; null if none. */
function spillInto(h: WeeklyHours, d: DayKey): Interval | null {
  const p = prevDay(d);
  return isPastMidnight(h, p, (h[p] ?? []).length - 1) ? h[d]![0] : null;
}

/** A day's own intervals: without yesterday's early part. */
function ownIntervals(h: WeeklyHours, d: DayKey): Interval[] {
  const day = h[d] ?? [];
  return spillInto(h, d) ? day.slice(1) : day;
}

/**
 * Copy one day's hours to Mon–Fri or to all 7 days, each a copy of its own. Hours past
 * midnight are copied whole: each target gets the interval and, on the next day, its early
 * part (Saturday's goes into Sunday and Sunday's wraps to Monday). A copied day keeps
 * yesterday's early part when yesterday isn't a target; a day after a target gets the
 * source's early part (or loses an old one). The source's own early part (from the day
 * before it) isn't copied. Refused, changing nothing, when any day would then overlap or
 * hold more than 3.
 */
export function copyTo(
  h: WeeklyHours,
  from: DayKey,
  target: 'weekdays' | 'all',
): { ok: true; hours: Hours } | { ok: false; error: 'overlap' | 'tooMany'; day: DayKey } {
  const targets = new Set<DayKey>(target === 'weekdays' ? WEEKDAYS : DAYS);
  const srcDay = h[from] ?? [];
  const srcOwn = ownIntervals(h, from);
  const srcEarly = isPastMidnight(h, from, srcDay.length - 1) ? h[nextDay(from)]![0] : null;
  const next: Hours = { ...h };
  for (const d of DAYS) {
    const isTarget = targets.has(d);
    const afterTarget = targets.has(prevDay(d));
    if (!isTarget && !afterTarget) continue;
    const own = isTarget ? srcOwn.map(copyIv) : ownIntervals(h, d);
    const early = afterTarget ? (srcEarly ? copyIv(srcEarly) : null) : spillInto(h, d);
    const list = early ? [early, ...own] : own;
    const problem = validateDay(list).find((e) => e.error !== 'order');
    if (problem) return { ok: false, error: problem.error as 'overlap' | 'tooMany', day: d };
    if (!isTarget && list.length === 0) {
      // Only the old early part was there: back to unknown, as when the toggle is turned off.
      if (h[d] && h[d]!.length > 0) delete next[d];
      continue;
    }
    next[d] = list;
  }
  return { ok: true, hours: next };
}

export type DayError = { index: number; error: 'order' | 'overlap' | 'tooMany' };

/**
 * A day's problems, by interval (the server's rules, checked first so its 400 never
 * shows): close after open; no overlap once sorted by opening (Save sorts them, so apart
 * but out of order is fine; the later-listed of two overlapping ones is flagged); 3 at most.
 */
export function validateDay(day: Interval[]): DayError[] {
  const errors: DayError[] = [];
  const flagged = new Set<number>();
  day.forEach((iv, index) => {
    if (iv.open === '24:00' || toMinutes(iv.close) <= toMinutes(iv.open)) {
      errors.push({ index, error: 'order' });
      flagged.add(index);
    }
  });
  const sorted = day.map((iv, index) => ({ iv, index })).sort((a, b) => toMinutes(a.iv.open) - toMinutes(b.iv.open) || a.index - b.index);
  for (let n = 1; n < sorted.length; n++) {
    const a = sorted[n - 1];
    const b = sorted[n];
    if (toMinutes(b.iv.open) < toMinutes(a.iv.close)) {
      const index = Math.max(a.index, b.index);
      if (!flagged.has(index)) {
        errors.push({ index, error: 'overlap' });
        flagged.add(index);
      }
    }
  }
  day.forEach((_, index) => {
    if (index >= MAX_INTERVALS && !flagged.has(index)) errors.push({ index, error: 'tooMany' });
  });
  return errors.sort((a, b) => a.index - b.index);
}

/** Every day's problems; empty means Save may run. */
export function validateHours(h: WeeklyHours | null): (DayError & { day: DayKey })[] {
  if (!h) return [];
  return DAYS.flatMap((day) => validateDay(h[day] ?? []).map((e) => ({ ...e, day })));
}

/** What Save stores: each day sorted by opening, and null when no day is known. */
export function hoursForSave(h: WeeklyHours | null): WeeklyHours | null {
  if (!h) return null;
  const next: Hours = {};
  for (const d of DAYS) {
    const day = h[d];
    if (day) next[d] = [...day].sort((a, b) => toMinutes(a.open) - toMinutes(b.open)).map((x) => ({ open: x.open, close: x.close }));
  }
  return tidy(next);
}

/** The 7 days starting on the locale's first weekday (ISO: 1 = Monday … 7 = Sunday). */
export function orderedDays(firstWeekday: number): DayKey[] {
  const start = firstWeekday >= 1 && firstWeekday <= 7 ? firstWeekday - 1 : 0;
  return DAYS.map((_, i) => DAYS[(start + i) % 7]);
}

export type HoursChip =
  | { key: 'hours.chip.24h' }
  | { key: 'hours.chip.openUntil'; time: string }
  | { key: 'hours.chip.closingSoon'; n: number }
  | { key: 'hours.chip.opensAt'; time: string }
  | { key: 'hours.chip.closedToday' }
  | null;

/** Within the hour before closing, the chip counts down. */
const SOON_MIN = 60;

/**
 * Today's chip (brief §1.6 table, in priority order). `time` is the gym's `HH:MM`;
 * format it with formatTime. A close at 24:00 followed by tomorrow's 00:00 carries on
 * to tomorrow's close (hours past midnight), for up to a week.
 */
export function hoursChip(h: WeeklyHours | null, now: Date): HoursChip {
  const key = BY_JS_DAY[now.getDay()];
  const today = h?.[key];
  if (!h || !today) return null;
  if (today.length === 0) return { key: 'hours.chip.closedToday' };
  const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const sorted = [...today].sort((a, b) => toMinutes(a.open) - toMinutes(b.open));
  const current = sorted.find((iv) => toMinutes(iv.open) <= nowMin && nowMin < toMinutes(iv.close));
  if (current) {
    if (current.open === '00:00' && current.close === '24:00') return { key: 'hours.chip.24h' };
    let close = current.close;
    let offset = 0;
    let day = key;
    while (close === '24:00' && offset < 7) {
      day = nextDay(day);
      const first = [...(h[day] ?? [])].sort((a, b) => toMinutes(a.open) - toMinutes(b.open))[0];
      if (!first || first.open !== '00:00') break;
      close = first.close;
      offset += 1;
    }
    const m = toMinutes(close);
    // Built from local fields, so a DST change between now and then is counted in real minutes.
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, Math.floor(m / 60), m % 60);
    const left = Math.ceil((at.getTime() - now.getTime()) / 60_000);
    return left <= SOON_MIN ? { key: 'hours.chip.closingSoon', n: Math.max(left, 1) } : { key: 'hours.chip.openUntil', time: close };
  }
  const later = sorted.find((iv) => toMinutes(iv.open) > nowMin);
  return later ? { key: 'hours.chip.opensAt', time: later.open } : { key: 'hours.chip.closedToday' };
}

/**
 * A gym time in the locale's clock: "22:00", or "10 pm" / "6:30 am" (`full` keeps the
 * minutes, "10:00 pm", as the editor shows intervals). 24:00 is midnight: "12 am" on a
 * 12-hour clock, "24:00" on a 24-hour one.
 */
export function formatTime(hhmm: string, uses24h: boolean, full = false): string {
  if (uses24h) return hhmm;
  const h = Number(hhmm.slice(0, 2));
  const mm = hhmm.slice(3, 5);
  const suffix = h < 12 || h === 24 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return mm === '00' && !full ? `${h12} ${suffix}` : `${h12}:${mm} ${suffix}`;
}

/** The chip's words, or null for no chip. */
export function chipText(chip: HoursChip, uses24h: boolean): string | null {
  if (!chip) return null;
  switch (chip.key) {
    case 'hours.chip.openUntil':
    case 'hours.chip.opensAt':
      return gfmt(chip.key, { time: formatTime(chip.time, uses24h) });
    case 'hours.chip.closingSoon':
      return gfmt(chip.key, { n: chip.n });
    default:
      return gymsCopy[chip.key];
  }
}
