/**
 * Day tags (P15, option A; owner decision 2026-12-03, #572): preset tags on a day, no free text.
 * A local stand-in for the shared keys until the server contract (docs/contracts/day-tags.md)
 * lands in @nokaru/shared; the names and rules here follow context-and-goals.md §1.
 *
 * - **Synced** like other entries (`day_tags`), except **period**: kept on this phone only, never
 *   synced, never on the connector (decision 4).
 * - **Water-shift tags** can explain a bump on the scale, so they hold the slow offer:
 *   creatine and new medicine for 28 days after the tag; period, travel and salty meal when tagged
 *   in the window's last 7 days. Safety messages still come first.
 * - Never logged: no tag values in logs or crash reports.
 */
export const DAY_TAGS = ['creatine', 'period', 'travel', 'saltyMeal', 'newMedicine', 'lateMeal', 'alcohol', 'shortNight', 'sore'] as const;
export type DayTag = (typeof DAY_TAGS)[number];

/** Kept on this phone only (never synced, never on the connector). */
export const PHONE_ONLY_TAGS: readonly DayTag[] = ['period'];
export const SYNCED_DAY_TAGS: readonly DayTag[] = DAY_TAGS.filter((t) => !PHONE_ONLY_TAGS.includes(t));

/** "Can shift the scale": the tags that hold the slow offer, in the sheet's order. */
export const WATER_SHIFT_TAGS: readonly DayTag[] = ['creatine', 'period', 'travel', 'saltyMeal', 'newMedicine'];
export const OTHER_TAGS: readonly DayTag[] = ['lateMeal', 'alcohol', 'shortNight', 'sore'];

/** How long after the tag it holds the offer (days, the tag's day included). */
export const HOLD_DAYS: Partial<Record<DayTag, number>> = { creatine: 28, newMedicine: 28, period: 7, travel: 7, saltyMeal: 7 };

export const isDayTag = (v: unknown): v is DayTag => typeof v === 'string' && (DAY_TAGS as readonly string[]).includes(v);

export interface TaggedDay {
  localDate: string;
  tag: DayTag;
}

const DAY_MS = 86_400_000;
const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * The water-shift tag that holds this week's offer, if any: the latest one whose hold still
 * covers `today` (tagged on or before it). Null when none.
 */
export function holdingTag(tags: readonly TaggedDay[], today: string): TaggedDay | null {
  let best: TaggedDay | null = null;
  for (const t of tags) {
    const days = HOLD_DAYS[t.tag];
    if (days == null) continue;
    const ago = daysFrom(t.localDate, today);
    if (ago < 0 || ago >= days) continue;
    if (!best || t.localDate > best.localDate || (t.localDate === best.localDate && WATER_SHIFT_TAGS.indexOf(t.tag) < WATER_SHIFT_TAGS.indexOf(best.tag))) best = t;
  }
  return best;
}
