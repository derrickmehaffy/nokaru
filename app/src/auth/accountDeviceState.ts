/**
 * Device-side state (kv and memory) that belongs to the signed-in account, cleared in one place
 * whenever that account's data is wiped: the account guard's other-account wipe and discard
 * (accountGuard.ts), and wipeLocal (server switch, account delete). A future wipe calls this and
 * can't miss a feature's state.
 * - the gym's account state (readiness, draft, trip, …: features/gym/accountState.ts);
 * - the Health Connect connection and its sync state (features/health/healthState.ts). Sign-out
 *   clears that one too (auth/client.ts signOut): the next account must connect itself.
 * - the steps target changes the check-in already tried this run (features/checkin/stepsTarget.ts,
 *   memory only): the next account's own baseline or raise must not be skipped as "tried".
 * Device-level keys (notification asks, the sample-steps dev record handled by wipeLocal) stay.
 */
import { clearGymAccountState } from '../features/gym/accountState';
import { resetStepsTries } from '../features/checkin/stepsTarget';
import { clearHealthConnection } from '../features/health/healthState';

export function clearAccountDeviceState(): void {
  clearGymAccountState();
  clearHealthConnection();
  resetStepsTries();
}
