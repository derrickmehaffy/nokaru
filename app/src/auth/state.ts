/**
 * Where the signed-in user stands, and the transitions between states.
 *
 *   no token                       → signedOut  (auth screens)
 *   token, /api/me role Pending    → pending
 *   token, Member, profile null    → needsSetup (setup/1)
 *   token, Member, profile         → member     (tabs)
 *   token, /api/me unreachable     → the cached result if there is one, else unreachable
 *
 * The session store (role, expired) stays the source of truth for sync gating.
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { ApiError, AUTH_TOKEN_KEY, resetUnauthorized } from '../api/client';
import { useSession } from '../state/session';
import { getMe } from './me';
import { CachedMeSchema, type CachedMe, type Role } from './schemas';

export type AuthStatus = 'loading' | 'signedOut' | 'pending' | 'needsSetup' | 'member' | 'unreachable';
export type AuthNotice = 'passwordChanged' | null;

/** kv key for the last /api/me result (role + whether a profile exists; no secrets). */
export const ME_CACHE_KEY = 'auth.me';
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
  setLockout: (lockout: AuthState['lockout']) => void;
  reset: () => void;
}

let refreshFlight: Promise<AuthStatus> | null = null;
let forbiddenInFlight = false;
let lastForbiddenAt = -Infinity;

export const useAuth = create<AuthState>()((set) => ({
  status: 'loading',
  notice: null,
  offline: false,
  lockout: null,
  setLockout: (lockout) => set({ lockout }),
  reset: () => {
    refreshFlight = null;
    forbiddenInFlight = false;
    lastForbiddenAt = -Infinity;
    set({ status: 'loading', notice: null, offline: false, lockout: null });
  },
}));

const setStatus = (status: AuthStatus, offline = false) => {
  useAuth.setState({ status, offline });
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
    console.warn('auth: could not read token', e);
    return null;
  }
}

async function deleteToken(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
  } catch (e) {
    console.warn('auth: could not delete token', e);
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
    console.warn('auth: could not write the /api/me cache', e);
  }
}

async function doRefresh(): Promise<AuthStatus> {
  const token = await readToken();
  if (!token) {
    useSession.getState().setRole(null);
    return setStatus('signedOut');
  }
  try {
    const me = await getMe();
    const cached = { role: me.role, hasProfile: me.profile != null };
    writeCachedMe(cached);
    useSession.getState().setRole(me.role);
    return setStatus(statusFor(cached.role, cached.hasProfile));
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'unauthorized') {
      await expireSession();
      return 'signedOut';
    }
    // Offline, server error or an unexpected 403: fall back to the last known answer.
    const cached = readCachedMe();
    if (cached) {
      useSession.getState().setRole(cached.role);
      return setStatus(statusFor(cached.role, cached.hasProfile), true);
    }
    return setStatus('unreachable', true);
  }
}

/** Re-reads the token and /api/me and updates status and role. Single-flight. */
export function refreshAuth(): Promise<AuthStatus> {
  refreshFlight ??= doRefresh().finally(() => {
    refreshFlight = null;
  });
  return refreshFlight;
}

/** After a token was stored by a sign-in: re-arm the 401 handler, then route by /api/me. */
export async function afterSignIn(): Promise<AuthStatus> {
  resetUnauthorized();
  useSession.getState().setExpired(false);
  useAuth.setState({ notice: null, lockout: null });
  return refreshAuth();
}

/** Forget the local session (token, role, cached /api/me). Outbox ops are kept. */
export async function clearLocalSession(notice: AuthNotice = null): Promise<void> {
  await deleteToken();
  writeCachedMe(null);
  useSession.getState().setRole(null);
  useAuth.setState({ status: 'signedOut', notice, offline: false });
}

/** A 401: the token is invalid or expired. Sign in again; the outbox is kept. */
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
