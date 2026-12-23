/**
 * Gym state kept in kv storage that belongs to the signed-in account: the readiness
 * result (health-related), the in-progress draft and bonus walk, the stop-signs and setup-seen flags, the trip,
 * the live voice logging outbox, the bands tip dismissals, the first-run gym step flag, the "Check your sled weights" list (gym ids), the
 * in-memory "This session" gym pick, the plan editor's open draft (in memory), and the recovery hint's choices for today. Cleared with
 * the local tables whenever another account's data is wiped (auth/accountGuard.ts,
 * features/settings/serverSwitch.ts), after the tables. Device-level keys (the notification permission
 * ask, the scheduled rest notification id) are not account data and stay.
 */
import Storage from 'expo-sqlite/kv-store';

import { BANDS_TIP_KEY } from '@/features/gyms/bandsTip';
import { FIRST_GYM_ASKED_KEY } from '@/features/gyms/firstRun';
import { CHECK_SLED_KEY } from '@/features/gyms/plates';
import { useGymChoice } from '@/state/gymChoice';
import { useGymPickerReturn } from '@/state/gymPickerReturn';
import { notifySessionsChanged } from './data';
import { clearDraft } from './draft';
import { TRIP_KEY } from './gymToday';
import { WALK_KEY } from './incline';
import { PUSHUP_RUNG_KEY } from './pushupLadder';
import { RUNG_BY_CLAUDE_KEY, RUNG_PENDING_KEY, RUNG_SEEDED_KEY } from './rungSync';
import { PREFS_SYNC_KEY } from '@/features/preferences/prefs';
import { setReadiness, STOP_SIGNS_SEEN_KEY } from './readiness';
import { SETUP_SEEN_KEY } from './setupSeen';
import { GYM_HR_AT_KEY } from './hrRereads';
import { resetLiveState } from './live/session';
import { clearRecoveryDay } from './recoveryDay';
import { clearBodyFigure } from './bodyFigureSetting';
import { clearStaleEdits } from './staleEdits';
import { usePlanEditor } from './planEditorStore';

export function clearGymAccountState(): void {
  setReadiness(null);
  clearDraft();
  // Live voice logging: anything queued for this account (a snapshot, results, a close) never goes
  // with another account's token.
  resetLiveState();
  for (const key of [STOP_SIGNS_SEEN_KEY, SETUP_SEEN_KEY, TRIP_KEY, BANDS_TIP_KEY, WALK_KEY, FIRST_GYM_ASKED_KEY, GYM_HR_AT_KEY, CHECK_SLED_KEY, PUSHUP_RUNG_KEY, RUNG_PENDING_KEY, RUNG_SEEDED_KEY, RUNG_BY_CLAUDE_KEY, PREFS_SYNC_KEY]) {
    try {
      Storage.removeItemSync(key);
    } catch {
      // ignore
    }
  }
  // The recovery hint's choices for today (Go lighter, Not today).
  clearRecoveryDay();
  // The muscle figure's body (P5): it says something about the person, so it goes with the account.
  clearBodyFigure();
  // An Edit sets save the server refused as stale holds the user's sets
  clearStaleEdits();
  // An open plan editor draft holds this account's plan and its text (training-plans.md §7a)
  usePlanEditor.getState().close();
  useGymChoice.getState().clear();
  useGymPickerReturn.getState().clear();
  // The tables were just wiped: the Move summary re-reads (it isn't a live query).
  notifySessionsChanged();
}
