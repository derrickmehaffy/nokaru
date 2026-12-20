/**
 * Day tags (P15, docs/contracts/day-tags.md; owner decision 2026-12-03, #572): the app's view of the
 * shared keys. Preset tags on a day, no free text.
 *
 * - **Synced** like other entries (`day_tags`), except the device-only tags (Period): kept on this
 *   phone only, never synced, never on the connector (§1).
 * - **Water-shift tags** can hold the slow offer at a check-in; the rule is shared
 *   (`contextTagFor`, §3), run on the phone with Period included.
 * - Never logged: no tag values in logs or crash reports.
 */
import { DAY_TAGS, DEVICE_ONLY_DAY_TAGS, isWaterShiftTag, SYNCED_DAY_TAGS, type DayTagKey } from '@nokaru/shared';

export { DAY_TAGS, SYNCED_DAY_TAGS };
export type DayTag = DayTagKey;

/** Kept on this phone only (never synced, never on the connector). */
export const PHONE_ONLY_TAGS: readonly DayTag[] = DEVICE_ONLY_DAY_TAGS;

/** The sheet's two groups, in the shared display order: "Can shift the scale" and "Other". */
export const WATER_SHIFT_TAGS: readonly DayTag[] = DAY_TAGS.filter((t) => isWaterShiftTag(t));
export const OTHER_TAGS: readonly DayTag[] = DAY_TAGS.filter((t) => !isWaterShiftTag(t));

export const isDayTag = (v: unknown): v is DayTag => typeof v === 'string' && (DAY_TAGS as readonly string[]).includes(v);

export interface TaggedDay {
  localDate: string;
  tag: DayTag;
}
