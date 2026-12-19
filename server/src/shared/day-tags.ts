/**
 * Day tags (docs/contracts/day-tags.md, P15 option A): preset tags on a day, never free text.
 * Pure constants, shared by the app, the server and the check-in rule (checkin/context-tag.ts).
 */

/** Every tag key, in the app's display order (§1). */
export const DAY_TAGS = ['creatine', 'period', 'travel', 'saltyMeal', 'newMedicine', 'lateMeal', 'alcohol', 'shortNight', 'sore'] as const;
export type DayTagKey = (typeof DAY_TAGS)[number];

/** The tag that never leaves the phone (§1): no server field, no sync, no connector. */
export const DEVICE_ONLY_DAY_TAGS = ['period'] as const satisfies readonly DayTagKey[];

/** The keys the server stores (`day-tags.tag`): every key but the device-only ones. */
export const SYNCED_DAY_TAGS = ['creatine', 'travel', 'saltyMeal', 'newMedicine', 'lateMeal', 'alcohol', 'shortNight', 'sore'] as const satisfies readonly DayTagKey[];
export type SyncedDayTag = (typeof SYNCED_DAY_TAGS)[number];

/**
 * The synced keys that can reveal health information (§4): read-only on the connector, in the
 * `sensitive_tags` health area. Period is sensitive too, but never on the server at all.
 */
export const SENSITIVE_DAY_TAGS = ['newMedicine', 'alcohol'] as const satisfies readonly SyncedDayTag[];

/** The synced keys the connector may write (§4), in the `day_tags` area. */
export const NEUTRAL_DAY_TAGS = ['creatine', 'travel', 'saltyMeal', 'lateMeal', 'shortNight', 'sore'] as const satisfies readonly SyncedDayTag[];
export type NeutralDayTag = (typeof NEUTRAL_DAY_TAGS)[number];

/**
 * The water-shift tags that can hold the slow offer (§3), and how:
 * - `since`: the shift builds for weeks after the tag (creatine, a new medicine), so the tag holds
 *   while the rate window ends within `DAY_TAG_SINCE_DAYS` days of it;
 * - `recent`: a short-lived shift, so the tag holds only when it is in the window's last 7 days.
 */
export const WATER_SHIFT_TAGS = {
  creatine: 'since',
  newMedicine: 'since',
  period: 'recent',
  travel: 'recent',
  saltyMeal: 'recent',
} as const satisfies Partial<Record<DayTagKey, 'since' | 'recent'>>;
export type WaterShiftTag = keyof typeof WATER_SHIFT_TAGS;

/** A `since` tag holds while the window's last day is 0–27 days after it (§3). */
export const DAY_TAG_SINCE_DAYS = 28;
/** A `recent` tag holds when it is on one of the window's last 7 days (§3). */
export const DAY_TAG_RECENT_DAYS = 7;

export const isWaterShiftTag = (tag: string): tag is WaterShiftTag => Object.prototype.hasOwnProperty.call(WATER_SHIFT_TAGS, tag);
