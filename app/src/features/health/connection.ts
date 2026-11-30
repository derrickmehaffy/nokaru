/**
 * Whose Health Connect connection this is (QA privacy blocker on #89). The stored connection
 * (healthState.ts) carries the account that connected; only that account, signed in as a member,
 * may read through it. Kept apart from connect.ts so readSteps and the check-in can ask without
 * importing the screens' code.
 */
import { readStoredUserId } from '@/auth/accountGuard';
import { useSession } from '@/state/session';
import { readHealthState } from './healthState';

/** The signed-in account's id as the account guard recorded it (auth.userId), or null. */
export function currentUserId(): string | null {
  const stored = readStoredUserId();
  return stored.ok ? stored.value : null;
}

/**
 * `connectedAt` when the stored connection belongs to the current account, else null. A connection
 * carrying another account's id (or none, from an older build) is "not connected".
 */
export function activeConnectedAt(): string | null {
  const s = readHealthState();
  if (!s.connectedAt || !s.userId) return null;
  return s.userId === currentUserId() ? s.connectedAt : null;
}

/** Reads may run: a signed-in member whose own connection this is. */
export function canReadSteps(): boolean {
  return useSession.getState().role === 'Member' && activeConnectedAt() !== null;
}
