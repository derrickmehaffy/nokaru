import { DAY_TAG_RECENT_DAYS, DAY_TAG_SINCE_DAYS, DAY_TAGS, WATER_SHIFT_TAGS, isWaterShiftTag, type DayTagKey, type WaterShiftTag } from '../day-tags';

/** A tag on a tracking day (day 1 is the start date; a day before it is 0 or less), as the check-in sees it. */
export type DayTagOnDay = { tag: DayTagKey; day: number };

/** The tag that holds this check-in's slow offer, and the tracking day it is on. */
export type ContextTag = { tag: WaterShiftTag; day: number };

/**
 * The water-shift tag that holds the slow offer at a check-in (day-tags.md §3), or null. Pure: the
 * app passes every tag it has (synced and device-only), so the period hold never leaves the phone.
 * The window's last day is `7 × completeWeeks` (rate.ts, A3); tags after it don't hold.
 * - A `since` tag (creatine, new medicine) holds while that last day is 0–27 days after it.
 * - A `recent` tag (period, travel, salty meal) holds on one of the window's last 7 days.
 * - Other tags never hold. Of several that hold, the latest day wins; on one day, DAY_TAGS order.
 */
export function contextTagFor(input: { tags: readonly DayTagOnDay[]; completeWeeks: number }): ContextTag | null {
  const windowTo = 7 * input.completeWeeks;
  let best: ContextTag | null = null;
  for (const { tag, day } of input.tags) {
    if (!isWaterShiftTag(tag) || !Number.isInteger(day) || day > windowTo) continue;
    const after = windowTo - day;
    const holds = WATER_SHIFT_TAGS[tag] === 'since' ? after < DAY_TAG_SINCE_DAYS : after < DAY_TAG_RECENT_DAYS;
    if (!holds) continue;
    if (!best || day > best.day || (day === best.day && DAY_TAGS.indexOf(tag) < DAY_TAGS.indexOf(best.tag))) best = { tag, day };
  }
  return best;
}
