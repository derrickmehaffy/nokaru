/**
 * Device-side state (kv and memory) that belongs to the signed-in account, cleared in one place
 * whenever that account's data is wiped: the account guard's other-account wipe and discard
 * (accountGuard.ts), and wipeLocal (server switch, account delete). A future wipe calls this and
 * can't miss a feature's state.
 * - the gym's account state (readiness, draft, trip, …: features/gym/accountState.ts);
 * - an ad-hoc workout in progress and its notification (features/activity/accountState.ts);
 * - the Health Connect connection and its sync state (features/health/healthState.ts). Sign-out
 *   clears that one too (auth/client.ts signOut): the next account must connect itself. With it
 *   go "Save gym sessions to Health Connect" and its "mine to write" ids (features/health/gymWrite),
 *   so the next account never upserts or deletes this account's records. Account delete deletes
 *   the records this phone wrote first, before this runs (settings/deleteAccount.ts).
 * - the reminders (features/reminders): scheduled ones cancelled, both off again. Sign-out
 *   clears them too, so a signed-out phone never nudges.
 * - the check-in's automatic steps change marker per week (features/checkin/stepsTarget.ts, kv
 *   `checkin.stepsAuto`): the next account's own baseline or raise must not be skipped.
 * - the quick-log widget's token (features/widget/token.ts): rotated, and the widget redrawn signed
 *   out. Sign-out does it too (auth/state.ts clearLocalSession).
 * - the Recipes list's search, filters and sort (features/recipes/browse/store.ts, kv
 *   `recipes.browse.sort`): the next account starts from the defaults (QA 2 on #629).
 * - the month-in-review dismissals (features/progress/MonthReview.tsx, kv
 *   `progress.monthReviewDismissed`): the next account sees its own last month.
 * - the bedtime the user aims for (features/checkin/sleepBedtime.ts, kv `checkin.sleepBedtime`).
 *   Sign-out clears it too (auth/state.ts clearLocalSession).
 * - the food profile's copy and pending answers (features/foodProfile/store.ts): private, and
 *   the next account's own.
 * - which gap's welcome-back card was hidden (features/today/comingBack.ts, kv
 *   `today.welcomeBackSeen`).
 * - the Period day tag's days (features/daytags/periodStore.ts, kv `daytags.period`): phone-only
 *   health data. Sign-out clears it too (auth/state.ts clearLocalSession).
 * Device-level keys (notification asks, the sample-steps dev record handled by wipeLocal) stay.
 */
import { clearActivityAccountState } from '../features/activity/accountState';
import { clearGymAccountState } from '../features/gym/accountState';
import { clearBedtime } from '../features/checkin/sleepBedtime';
import { clearStepsAutoMarks } from '../features/checkin/stepsTarget';
import { clearFoodProfileLocal } from '../features/foodProfile/store';
import { clearHealthConnection } from '../features/health/healthState';
import { resetBrowse } from '../features/recipes/browse/store';
import { clearMonthReviewDismissed } from '../features/progress/MonthReview';
import { clearReminders } from '../features/reminders/notify';
import { resetWidgetForSignOut } from '../features/widget/store';
import { clearWelcomeBackSeen } from '../features/today/comingBack';
import { clearOwnMaxHr } from '../features/activity/hrZones';
import { clearPeriodDays } from '../features/daytags/periodStore';

export function clearAccountDeviceState(): void {
  clearGymAccountState();
  clearActivityAccountState();
  clearHealthConnection();
  clearReminders();
  clearStepsAutoMarks();
  resetWidgetForSignOut();
  resetBrowse();
  clearMonthReviewDismissed();
  clearWelcomeBackSeen();
  clearBedtime();
  clearOwnMaxHr();
  clearFoodProfileLocal();
  clearPeriodDays();
}
