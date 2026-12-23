/**
 * Where the signed-in user stands, and the transitions between states.
 *
 *   no token                       → signedOut  (auth screens)
 *   token, /api/me role Pending    → pending
 *   token, Member, profile null    → needsSetup (setup/1)
 *   token, Member, profile         → member     (tabs)
 *   token, /api/me unreachable     → the cached result if there is one, else unreachable
 *   another account's ops pending  → accountSwitch (discard them or sign out)
 *
 * The session store (role, expired) stays the source of truth for sync gating.
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { ApiError, AUTH_TOKEN_KEY, resetUnauthorized } from '../api/client';
import { withSyncStopped } from '../data/sync';
import { clearProfile, setProfile } from '../state/profile';
import { useSession } from '../state/session';
import { useSetupDraft } from '../state/setupDraft';
import { clearBedtime } from '../features/checkin/sleepBedtime';
import { clearReminders } from '../features/reminders/notify';
import { cancelRestNotificationForSignOut } from '../features/gym/notify';
import { applyServerRung } from '../features/gym/rungSync';
import { applyServerPrefs } from '../features/preferences/prefs';
import { resetTargetsOffer } from '../features/targetsUpdate/offer';
import { resetWidgetForSignOut } from '../features/widget/store';
import { clearBodyPhotosForced, clearPhotosRemovedNotice } from '../features/progress/body/photos/files';
import { clearRecovery } from '../features/health/recovery/store';
import { clearPeriodDays } from '../features/daytags/periodStore';
import type { AccountGuard } from './accountGuard';
import { getMe } from './me';
import { CachedMeSchema, type CachedMe, type Role } from './schemas';
import { errorKind } from '@/features/meal/logSafe';
import { clearOwnMaxHr } from '../features/activity/hrZones';
import { usePlanEditor } from '../features/gym/planEditorStore';

export type AuthStatus =
  | 'loading'
  | 'signedOut'
  | 'pending'
  | 'needsSetup'
  | 'member'
  | 'unreachable'
  /** Signed in as a different account while the previous one has unsynced ops (see accountGuard.ts). */
  | 'accountSwitch';
export type AuthNotice =
  | 'passwordChanged'
  | 'emailVerified'
  | 'guardError'
  | 'accountDeleted'
  /** Signed out: this session never passed the second step (403 TWO_FACTOR_REQUIRED). */
  | 'twoFactorRequired'
  /** An email-code sign-in for an account with two-step sign-in on (403 PASSWORD_SIGN_IN_REQUIRED). */
  | 'passwordSignInRequired'
  /** The two-step sign-in challenge expired (10 minutes) or ran out of tries: password again. */
  | 'twoStepRestart'
  | null;

/** kv key for the last /api/me result (role + whether a profile exists; no secrets). */
export const ME_CACHE_KEY = 'auth.me';
/**
 * Set once an account has signed in on this install (kept across sign-outs). Without it the
 * sign-in screen is a first run: "Sign in", never "Welcome back" or "Session expired" (UX audit:
 * a fresh install said both).
 */
export const SIGNED_IN_BEFORE_KEY = 'auth.signedInBefore';

/** Whether an account has signed in on this install before (an older install's /api/me cache counts). */
export function hasSignedInBefore(): boolean {
  try {
    return Storage.getItemSync(SIGNED_IN_BEFORE_KEY) === '1' || Storage.getItemSync(ME_CACHE_KEY) != null;
  } catch {
    return false;
  }
}

function markSignedIn(): void {
  try {
    Storage.setItemSync(SIGNED_IN_BEFORE_KEY, '1');
  } catch (e) {
    console.warn('auth: could not record the first sign-in', errorKind(e));
  }
}
export const LOCKOUT_MS = 15 * 60_000;
/** A 403 re-fetches /api/me at most once per this window (and never while one is in flight). */
export const FORBIDDEN_REFETCH_COOLDOWN_MS = 5_000;

interface AuthState {
  status: AuthStatus;
  notice: AuthNotice;
  /** The last refresh couldn't reach /api/me and used the cached answer (or none). */
  offline: boolean;
  /** ACCOUNT_LOCKED seen for this email until this time (ms epoch). */
  lockout: { email: string; until: number } | null;
  /** Set with status 'accountSwitch': how many unsynced ops the previous account left. */
  accountSwitch: { pending: number; userId: string } | null;
  setLockout: (lockout: AuthState['lockout']) => void;
  reset: () => void;
}

let refreshFlight: Promise<AuthStatus> | null = null;
/**
 * Bumped by sign-in and sign-out. A refresh started under an older generation
 * drops its result, so a slow /api/me can't overwrite a newer session state.
 */
let generation = 0;
let accountGuard: AccountGuard | null = null;

/** The gate installs the DB-backed guard (tests may install one or none). */
export function setAccountGuard(guard: AccountGuard | null): void {
  accountGuard = guard;
}
let forbiddenInFlight = false;
let lastForbiddenAt = -Infinity;

export const useAuth = create<AuthState>()((set) => ({
  status: 'loading',
  notice: null,
  offline: false,
  lockout: null,
  accountSwitch: null,
  setLockout: (lockout) => set({ lockout }),
  reset: () => {
    refreshFlight = null;
    generation++;
    forbiddenInFlight = false;
    lastForbiddenAt = -Infinity;
    set({ status: 'loading', notice: null, offline: false, lockout: null, accountSwitch: null });
  },
}));

const setStatus = (status: AuthStatus, offline = false) => {
  useAuth.setState({ status, offline, accountSwitch: null });
  return status;
};

export function statusFor(role: Role, hasProfile: boolean): AuthStatus {
  if (role === 'Pending') return 'pending';
  return hasProfile ? 'member' : 'needsSetup';
}

export async function readToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(AUTH_TOKEN_KEY);
  } catch (e) {
    console.warn('auth: could not read token', errorKind(e));
    return null;
  }
}

async function deleteToken(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
  } catch (e) {
    console.warn('auth: could not delete token', errorKind(e));
  }
}

function readCachedMe(): CachedMe | null {
  try {
    const raw = Storage.getItemSync(ME_CACHE_KEY);
    if (!raw) return null;
    const parsed = CachedMeSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function writeCachedMe(me: CachedMe | null): void {
  try {
    if (me) Storage.setItemSync(ME_CACHE_KEY, JSON.stringify(me));
    else Storage.removeItemSync(ME_CACHE_KEY);
  } catch (e) {
    console.warn('auth: could not write the /api/me cache', errorKind(e));
  }
}

async function doRefresh(gen: number): Promise<AuthStatus> {
  const stale = () => gen !== generation;
  const token = await readToken();
  if (stale()) return useAuth.getState().status;
  if (!token) {
    useSession.getState().setRole(null);
    return setStatus('signedOut');
  }
  try {
    const me = await getMe();
    if (stale()) return useAuth.getState().status;
    if (accountGuard) {
      const verdict = await accountGuard.check(me.user.documentId);
      if (stale()) return useAuth.getState().status;
      if (!verdict.ok && verdict.reason === 'error') {
        // Fail closed: never sign in over local data we couldn't check.
        await clearLocalSession('guardError');
        return 'signedOut';
      }
      if (!verdict.ok) {
        // Hold everything (no role → no sync) until the user discards or signs out.
        useSession.getState().setRole(null);
        useAuth.setState({
          status: 'accountSwitch',
          offline: false,
          accountSwitch: { pending: verdict.pending, userId: me.user.documentId },
        });
        return 'accountSwitch';
      }
    }
    const cached = { role: me.role, hasProfile: me.profile != null };
    writeCachedMe(cached);
    markSignedIn();
    // Today reads targets, timezone and units from the cached profile (offline too).
    if (me.profile) setProfile(me.profile, { fromServer: true });
    // The push-up rung (profile.md `pushupRung`): kv follows the server's, behind its app-config flag
    applyServerRung(me.profile);
    // Synced preferences (preferences.md §2): adopted into the device's settings, behind their flag
    applyServerPrefs(me.profile);
    useSession.getState().setRole(me.role);
    return setStatus(statusFor(cached.role, cached.hasProfile));
  } catch (e) {
    if (stale()) return useAuth.getState().status;
    if (e instanceof ApiError && e.kind === 'unauthorized') {
      await expireSession();
      return 'signedOut';
    }
    // Offline, server error or an unexpected 403: fall back to the last known answer.
    // (A cached answer only exists for the account that passed the guard.)
    const cached = readCachedMe();
    if (cached) {
      useSession.getState().setRole(cached.role);
      return setStatus(statusFor(cached.role, cached.hasProfile), true);
    }
    return setStatus('unreachable', true);
  }
}

/** Re-reads the token and /api/me and updates status and role. Single-flight per generation. */
export function refreshAuth(): Promise<AuthStatus> {
  if (!refreshFlight) {
    const flight: Promise<AuthStatus> = doRefresh(generation).finally(() => {
      if (refreshFlight === flight) refreshFlight = null;
    });
    refreshFlight = flight;
  }
  return refreshFlight;
}

/** Start a new session generation: in-flight refreshes become stale and the next one is fresh. */
function newGeneration(): void {
  generation++;
  refreshFlight = null;
}

/** After a token was stored by a sign-in: re-arm the 401 handler, then route by /api/me (fresh flight). */
export async function afterSignIn(): Promise<AuthStatus> {
  newGeneration();
  clearPhotosRemovedNotice();
  resetUnauthorized();
  useSession.getState().setExpired(false);
  useAuth.setState({ notice: null, lockout: null });
  return refreshAuth();
}

/**
 * Setup saved the profile: the cached /api/me now says there is one and the
 * status is member (the gate routes to the tabs, even if the refresh below
 * can't reach the server). Then /api/me is re-fetched in a fresh generation.
 */
export function profileSaved(): Promise<AuthStatus> {
  const cached = readCachedMe();
  writeCachedMe({ role: cached?.role ?? 'Member', hasProfile: true });
  newGeneration();
  setStatus('member');
  return refreshAuth();
}

/** The user chose to discard the previous account's unsynced ops: wipe, then continue as this account. */
export async function discardOtherAccountData(): Promise<AuthStatus> {
  const pendingSwitch = useAuth.getState().accountSwitch;
  if (!pendingSwitch || !accountGuard) return useAuth.getState().status;
  try {
    await accountGuard.discard(pendingSwitch.userId);
  } catch (e) {
    console.warn('auth: could not discard the other account\'s data', errorKind(e));
    await clearLocalSession('guardError');
    return 'signedOut';
  }
  newGeneration();
  return refreshAuth();
}

/**
 * Forget the local session (token, role, cached /api/me) and cancel this account's reminders.
 * Outbox ops and `auth.userId` are kept.
 * Any in-flight sync is cancelled and awaited first: a flush started under this account
 * must not keep sending its ops (or writing acks) once the session is gone.
 */
export async function clearLocalSession(notice: AuthNotice = null): Promise<void> {
  newGeneration();
  // Progress photos (PM's final rule with Security, #475): every sign-out but one deletes them. A
  // chosen one already has (auth/client.ts signOut, after the warning). A forced one (a 401, which
  // can't tell expiry from a revoke; a reset password; a failed local check) deletes them here, and
  // the sign-in screen says so. Only "two-step now required" keeps them: the same person returns.
  // The recovery hint's overnight heart-rate nights follow the same rule (PM, #493): a chosen
  // sign-out already cleared them with the Health Connect connection.
  if (notice !== 'twoFactorRequired') {
    clearBodyPhotosForced();
    clearRecovery();
  }
  // The reminders are this account's: nothing fires for a signed-out phone. Here, so every way of
  // signing out clears them: the Sign out button, and a forced one (401: expired or revoked session)
  clearReminders();
  // The bedtime the user aims for is this account's too (review-share-sleep-media.md §3: cleared on sign-out)
  clearBedtime();
  // The user's own maximum heart rate (heart-rate-zones.md Z1): health data kept on this phone, every sign-out
  clearOwnMaxHr();
  // The Period day tag lives on this phone only (owner decision 2026-12-03, #572): every sign-out
  clearPeriodDays();
  // The gym's pending "Rest done" and its "Log as planned" nonce: no button on a signed-out phone.
  void cancelRestNotificationForSignOut();
  // "Update my targets?" was asked of this account: the next one is asked afresh (targets-v2.md §3)
  resetTargetsOffer();
  // The quick-log widget: a new token (no tap drawn for this session is trusted again) and the
  // signed-out face at once. Here, so every sign-out does it: the button, a 401, account delete
  // and a server switch (both end in this call).
  resetWidgetForSignOut();
  useSession.getState().setRole(null);
  await withSyncStopped(async () => {
    await deleteToken();
    writeCachedMe(null);
    clearProfile();
    // A half-finished setup belongs to this session only.
    useSetupDraft.getState().reset();
    // An open plan editor draft is this account's: a Save after the next sign-in must never write it there
    usePlanEditor.getState().close();
    useSession.getState().setRole(null);
    useAuth.setState({ status: 'signedOut', notice, offline: false, accountSwitch: null });
  });
}

/**
 * A 401: the token is invalid or expired. Sign in again; the outbox is kept. Progress photos go
 * (clearLocalSession): a 401 can't tell an expired session from a revoked one (a lost phone).
 */
export async function expireSession(): Promise<void> {
  useSession.getState().setExpired(true);
  await clearLocalSession();
}

/** A 403 with a token: the role may have changed, so re-fetch /api/me (debounced). Never signs out. */
export function handleForbidden(now: number = Date.now()): void {
  if (forbiddenInFlight || now - lastForbiddenAt < FORBIDDEN_REFETCH_COOLDOWN_MS) return;
  lastForbiddenAt = now;
  forbiddenInFlight = true;
  void readToken()
    .then((token) => (token ? refreshAuth() : undefined))
    .finally(() => {
      forbiddenInFlight = false;
    });
}
