/**
 * Settings › Delete account (docs/contracts/auth-endpoints.md, "DELETE /api/me").
 *
 * `DELETE /api/me` with `{ password }`, from a Pending or Member user. The call
 * handles its own 401/403 (`handleAuthErrors: false`): a 403 here means the
 * password wasn't verified, not that the role changed, so the global /api/me
 * refetch and the 401 sign-out never run for it.
 *
 *  - Sync is held from before the request until the outcome is applied.
 *  - 204: the server revoked every session and deleted everything. Wipe every local table and the outbox, the account's kv keys and the
 *    token (the server switch's helper), then sign out locally with the notice.
 *    `server.url` is kept.
 *  - 403 password_not_verified, 429, 400, offline, a server error: nothing
 *    local changes.
 *  - 401, or a 403 without that code (no valid token): signed out, nothing
 *    wiped, since nothing was confirmed deleted. A 403 TWO_FACTOR_REQUIRED signs out with
 *    the "sign in again with your code" note.
 *
 * The password is never logged and goes only into this request's body.
 */
import { ApiError, apiFetch, TWO_FACTOR_REQUIRED } from '../../api/client';
import { clearLocalSession, expireSession, readToken } from '../../auth/state';
import type { Db } from '../../data/db';
import { withSyncStopped } from '../../data/sync';
import { deleteWrittenGymRecords } from '../health/gymWrite/writer';
import { deleteWrittenWeightAndWater } from '../health/recordWrite/writer';
import { wipeLocal } from './serverSwitch';

/** The server refuses longer passwords with 400 (the contract's limit). */
export const DELETE_PASSWORD_MAX = 256;

export type DeleteOutcome =
  | 'deleted'
  /** 403 password_not_verified: wrong password (or no password sign-in). */
  | 'notVerified'
  /** 429 too_many_attempts: 5 wrong passwords in 15 minutes. */
  | 'tooMany'
  /** 400: the password is missing, empty or too long. */
  | 'invalid'
  | 'offline'
  /** 401, or a 403 without the password code: no valid token. Signed out locally, nothing wiped. */
  | 'signedOut'
  | 'server';

export const DELETE_MESSAGES: Record<Exclude<DeleteOutcome, 'deleted' | 'signedOut' | 'invalid'>, string> = {
  notVerified: "Your password couldn't be verified.",
  tooMany: 'Too many tries. Please wait a few minutes and try again.',
  // No claim either way: the request may have reached the server before the connection failed.
  offline: "Can't reach the server. Try again in a moment.",
  server: "Can't reach the server. Try again in a moment.",
};
export const DELETE_FIELD_ERROR = `Enter your current password (${DELETE_PASSWORD_MAX} characters or fewer).`;

const codeOf = (body: unknown): string | undefined =>
  (body as { error?: { details?: { code?: unknown } } } | undefined)?.error?.details?.code as string | undefined;

function outcomeOf(e: unknown): DeleteOutcome {
  if (!(e instanceof ApiError)) return 'server';
  if (e.kind === 'offline') return 'offline';
  if (e.status === 429) return 'tooMany';
  if (e.status === 400) return 'invalid';
  if (e.status === 403) return codeOf(e.body) === 'password_not_verified' ? 'notVerified' : 'signedOut';
  if (e.status === 401) return 'signedOut';
  return 'server';
}

/** Wipes this device's copy of the deleted account and signs out with the notice. Sync is held. */
async function forgetDeletedAccount(db: Db): Promise<void> {
  // The gym sessions this device wrote to Health Connect go first, best effort: wipeLocal empties
  // the list of them (clearAccountDeviceState; gym.md, privacy)
  await deleteWrittenGymRecords();
  await deleteWrittenWeightAndWater();
  try {
    wipeLocal(db);
  } catch (e) {
    // The account is gone on the server either way; the cross-account guard
    // still protects whatever is left at the next sign-in.
    console.warn('deleteAccount: could not wipe local data', e);
  }
  await clearLocalSession('accountDeleted');
}

/**
 * Sync is held for the whole call: no flush or pull runs while the DELETE is in
 * flight (so none can send ops or hit a late 401 that would overwrite the
 * "accountDeleted" notice), and it resumes on any outcome but 204.
 */
export async function deleteAccount(db: Db, password: string): Promise<DeleteOutcome> {
  if (!password || password.length > DELETE_PASSWORD_MAX) return 'invalid';
  if (!(await readToken())) {
    await clearLocalSession();
    return 'signedOut';
  }
  return withSyncStopped(async () => {
    let outcome: DeleteOutcome;
    let twoStep = false;
    try {
      await apiFetch('/api/me', {
        method: 'DELETE',
        body: JSON.stringify({ password }),
        handleAuthErrors: false,
      });
      outcome = 'deleted';
    } catch (e) {
      outcome = outcomeOf(e);
      twoStep = e instanceof ApiError && e.status === 403 && e.code === TWO_FACTOR_REQUIRED;
    }
    if (outcome === 'deleted') await forgetDeletedAccount(db);
    // A session that skipped the second step: sign in again, with the note (nothing wiped)
    else if (outcome === 'signedOut' && twoStep) await clearLocalSession('twoFactorRequired');
    else if (outcome === 'signedOut') await expireSession();
    return outcome;
  });
}
