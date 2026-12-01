/**
 * Whether Today shows the Monday check-in banner, and which variant. Computed from local tables
 * only (synchronous drizzle reads), so it never waits on the network:
 * - due from the check-in's Monday through Sunday, until that week's check-in is completed
 *   (`isCheckInDue` over the `check_ins` table); Later records nothing, so it stays;
 * - nothing before the first complete tracking week;
 * - the safety variant when the shared decision (the same week model the sheet reads, model.ts)
 *   has a safety message for the week in review.
 * Dates are the profile's days, like the gym and the server (useProfileToday, profileDate.ts);
 * only the steps rows keep the phone's days.
 */
import type { Profile } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { CHECKIN_UI_ENABLED } from './flags';
import { buildCheckInWeek, medicationModeOf, type CheckInWeekModel } from './model';

export interface CheckInBannerState {
  /** `safety`: the sheet opens on a safety card ("one thing to look at first"). */
  kind: 'ready' | 'safety';
  weekOf: string;
  weekNo: number;
}

/** The banner for a computed week (null: nothing due). */
export function bannerOf(week: CheckInWeekModel | null): CheckInBannerState | null {
  if (!week) return null;
  return { kind: week.decision.messages.length > 0 ? 'safety' : 'ready', weekOf: week.weekOf, weekNo: week.weekNo };
}

/** The banner for the profile's `today`, or null when there's none (or the check-in UI is off). */
export function checkInBannerState(
  db: Db,
  a: { today: string; profile: Profile | null; timeZone?: string },
): CheckInBannerState | null {
  if (!CHECKIN_UI_ENABLED) return null;
  return bannerOf(buildCheckInWeek(db, { ...a, medicationMode: medicationModeOf(a.profile), steps: null }));
}
