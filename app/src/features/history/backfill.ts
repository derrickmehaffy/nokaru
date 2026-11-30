/**
 * Backfill: logging for a past day. A meal or weigh-in for `localDate` is stamped at a fixed
 * time of that day in the profile's timezone, so its `localDate` (derived from the instant by
 * logTextMeal / logWeight) is that date exactly, whatever the device's own zone or DST.
 */
import { localDateOf, type Slot } from '@nokaru/shared';

/** The time of day a backfilled meal is stamped at, per slot (24 h, local). */
export const BACKFILL_TIME: Record<Slot, string> = {
  breakfast: '08:00',
  lunch: '12:30',
  snack: '15:30',
  dinner: '18:30',
};
/** The time of day a backfilled weigh-in is stamped at. */
export const WEIGH_IN_TIME = '07:00';

/** `tz`'s offset from UTC at the instant `at`, in ms (positive east of Greenwich). */
function offsetMs(at: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return wall - Math.floor(at / 1000) * 1000;
}

/**
 * The instant at wall-clock `hhmm` on `localDate` in `tz` (epoch ms), DST-safe. It tries the
 * zone's offsets from a day either side: when the wall time exists, the earlier match wins (the
 * first of a repeated fall-back hour); inside a spring-forward gap, the later candidate is just
 * after the gap, still on the same date.
 */
export function zonedInstant(localDate: string, hhmm: string, tz: string): number {
  const [y, m, d] = localDate.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  // A day either side: far enough to sit on each side of a change in any zone (UTC−12 to +14)
  const DAY = 24 * 3_600_000;
  const candidates = [wall - offsetMs(wall - DAY, tz), wall - offsetMs(wall + DAY, tz)];
  const exact = candidates.filter((at) => at + offsetMs(at, tz) === wall).sort((a, b) => a - b);
  return exact.length > 0 ? exact[0] : Math.max(...candidates);
}

/** When a meal for `localDate` in `slot` is stamped. */
export const backfillMealAt = (localDate: string, slot: Slot, tz: string): number =>
  zonedInstant(localDate, BACKFILL_TIME[slot], tz);

/** When a weigh-in for `localDate` is stamped. */
export const backfillWeighInAt = (localDate: string, tz: string): number => zonedInstant(localDate, WEIGH_IN_TIME, tz);

/** Whether an instant really falls on `localDate` in `tz` (the invariant backfill keeps). */
export const fallsOn = (at: number, localDate: string, tz: string): boolean => localDateOf(new Date(at), tz) === localDate;
