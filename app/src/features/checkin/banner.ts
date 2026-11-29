/**
 * Whether Today shows the Monday check-in banner, and which variant. Computed from local tables
 * only (synchronous drizzle reads), so it never waits on the network:
 * - due from the check-in's Monday through Sunday, until that week's check-in is completed
 *   (`isCheckInDue` over the `check_ins` table); Later records nothing, so it stays;
 * - nothing before the first complete tracking week;
 * - the safety variant when the shared decision (on the same inputs the sheet uses) has a safety
 *   message for the week in review.
 * Dates are device-local, like the rest of the check-in (week.ts, data.ts).
 */
import { checkInDecision, computeTargets, type Profile } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { dailyTargets } from '@/features/today/logic';
import { checkInHistory } from './data';
import { CHECKIN_UI_ENABLED } from './flags';
import { assembleInputs, decisionInput } from './inputs';
import { isCheckInDue } from './week';

export interface CheckInBannerState {
  /** `safety`: the sheet opens on a safety card ("one thing to look at first"). */
  kind: 'ready' | 'safety';
  weekOf: string;
  weekNo: number;
}

/** Whether the week has a safety message; false when the inputs can't be put together. */
function hasSafetyMessage(db: Db, today: string, profile: Profile, timeZone: string | undefined): boolean {
  const basis = profile.formulaBasis ?? profile.sex;
  const daily = dailyTargets(profile, today);
  if (!basis || !daily) return false;
  try {
    const { tdee } = computeTargets(
      {
        formulaBasis: basis,
        birthDate: profile.birthDate,
        heightCm: profile.heightCm,
        weightKg: profile.startWeightKg,
        activityLevel: profile.activityLevel,
        goalWeightKg: profile.goalWeightKg,
      },
      today,
    );
    const inputs = assembleInputs(db, {
      today,
      profile: { ...profile, formulaBasis: basis },
      targets: { calories: daily.calories, proteinG: daily.proteinG, tdee },
      // Medication mode is phase 3; the workouts gap doesn't touch safety
      medicationMode: false,
      planActive: false,
      history: checkInHistory(db, timeZone ? { timeZone } : {}),
      // No Health Connect yet: nothing steps-related
      steps: null,
    });
    return checkInDecision(decisionInput(inputs)).messages.length > 0;
  } catch (e) {
    console.warn('checkin: could not assemble the week for the banner', e);
    return false;
  }
}

/** The banner for device-local `today`, or null when there's none (or the check-in UI is off). */
export function checkInBannerState(
  db: Db,
  a: { today: string; profile: Profile | null; timeZone?: string },
): CheckInBannerState | null {
  if (!CHECKIN_UI_ENABLED || !a.profile?.startDate) return null;
  const history = checkInHistory(db, a.timeZone ? { timeZone: a.timeZone } : {});
  const week = isCheckInDue({ today: a.today, startDate: a.profile.startDate, lastCompletedWeekOf: history.lastCompletedWeekOf() });
  if (!week.due) return null;
  const kind = hasSafetyMessage(db, a.today, a.profile, a.timeZone) ? 'safety' : 'ready';
  return { kind, weekOf: week.weekOf, weekNo: week.weekNo };
}
