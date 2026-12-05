import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRootNavigationState, useRouter, useSegments, type Href } from 'expo-router';

import { onForbidden, onTwoFactorRequired, onUnauthorized } from '../api/client';
import { useTheme } from '../theme/ThemeProvider';
import type { AccountGuard } from './accountGuard';
import { signOut } from './client';
import { expireSession, handleForbidden, refreshAuth, setAccountGuard, useAuth, type AuthStatus } from './state';
import { AccountSwitchSheet } from './ui/AccountSwitchSheet';
import { Unreachable } from './ui/Unreachable';

/** /api/auth/verify-email, /api/auth/reset-password/[token] and the nokaru:// twins. */
export function isEmailLinkRoute(segments: readonly string[]): boolean {
  const [a, b] = segments;
  if (a === 'api') return b === 'auth';
  return a === 'verify-email' || a === 'reset-password';
}

/**
 * Settings › About, its licences and Developer options also work signed out or
 * pending: a build pointed at an unreachable server must be able to switch back.
 */
export function isPublicSettingsRoute(segments: readonly string[]): boolean {
  const [group, page] = segments;
  return group === 'settings' && (page === 'about' || page === 'licences' || page === 'developer');
}

/** Settings › Delete account: Members reach it from Settings; Pending users and Members still in setup by a link. */
export function isDeleteAccountRoute(segments: readonly string[]): boolean {
  const [group, page] = segments;
  return group === 'settings' && page === 'delete-account';
}

/**
 * True while the gate's cover (or the unreachable / account-switch screen) hides the route under it.
 * The route is already mounted there on a cold start (status `loading` until /api/me answers), so a
 * screen that acts on arrival (Today's log-box focus from a link) waits for this to turn false.
 * Outside a gate (tests, previews) it is false.
 */
const GateCoveredContext = createContext(false);
export function useAuthGateCovered(): boolean {
  return useContext(GateCoveredContext);
}

/** Where `status` must be, or null if the current route is already right. */
export function redirectFor(status: AuthStatus, segments: readonly string[]): Href | null {
  const [group, page] = segments;
  const inAuth = group === '(auth)';
  // Email links (App Links and the nokaru:// fallback) run in any state.
  if (isEmailLinkRoute(segments)) return null;
  // A reset link works whatever state the device is in.
  if (inAuth && page === 'reset') return null;
  if ((status === 'signedOut' || status === 'pending') && isPublicSettingsRoute(segments)) return null;
  if ((status === 'pending' || status === 'needsSetup') && isDeleteAccountRoute(segments)) return null;
  switch (status) {
    case 'signedOut':
      return inAuth && page !== 'pending' ? null : '/login';
    case 'pending':
      return inAuth && page === 'pending' ? null : '/pending';
    case 'needsSetup':
      return group === 'setup' ? null : '/setup/1';
    case 'member':
      return inAuth || group === 'setup' ? '/' : null;
    default:
      return null;
  }
}

/**
 * Routes by auth status (see state.ts) and wires the API client's 401/403
 * hooks: 401 → forget the token and sign in again ("Session expired");
 * 403 with a token → re-fetch /api/me, never sign out; but 403 TWO_FACTOR_REQUIRED → sign out
 * and sign in again with a note (the session skipped the second step).
 * `accountGuard` (DB-backed in the app) runs on every /api/me answer before
 * the session counts as signed in; see accountGuard.ts.
 */
export function AuthGate({ children, accountGuard }: { children: ReactNode; accountGuard?: AccountGuard }) {
  const { t } = useTheme();
  const status = useAuth((s) => s.status);
  const segments = useSegments();
  const router = useRouter();
  const navReady = useRootNavigationState()?.key != null;

  useEffect(() => {
    setAccountGuard(accountGuard ?? null);
    const offUnauthorized = onUnauthorized(() => void expireSession());
    const offForbidden = onForbidden(() => handleForbidden());
    // A session that never passed the second step: sign out (outbox and pending patch kept), with a note.
    const offTwoFactor = onTwoFactorRequired(() => void signOut('twoFactorRequired'));
    void refreshAuth();
    return () => {
      offUnauthorized();
      offForbidden();
      offTwoFactor();
      setAccountGuard(null);
    };
  }, [accountGuard]);

  const target = redirectFor(status, segments);
  useEffect(() => {
    if (navReady && target) router.replace(target);
  }, [navReady, target, router]);

  let overlay = null;
  if (status === 'unreachable') overlay = <Unreachable />;
  else if (status === 'accountSwitch') overlay = <AccountSwitchSheet />;
  else if (status === 'loading' || target) {
    // Cover the stale route until the redirect lands (no flash of tabs).
    overlay = <View style={{ flex: 1, backgroundColor: t.bg }} testID="auth-gate-cover" />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {/* While covered, the route underneath is hidden from TalkBack too. */}
      <View
        testID="auth-gate-content"
        style={{ flex: 1 }}
        importantForAccessibility={overlay ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={overlay != null}
      >
        <GateCoveredContext.Provider value={overlay != null}>{children}</GateCoveredContext.Provider>
      </View>
      {overlay ? <View style={StyleSheet.absoluteFill}>{overlay}</View> : null}
    </View>
  );
}
