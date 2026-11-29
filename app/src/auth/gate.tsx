import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRootNavigationState, useRouter, useSegments, type Href } from 'expo-router';

import { onForbidden, onUnauthorized } from '../api/client';
import { useTheme } from '../theme/ThemeProvider';
import { expireSession, handleForbidden, refreshAuth, useAuth, type AuthStatus } from './state';
import { Unreachable } from './ui/Unreachable';

/** Where `status` must be, or null if the current route is already right. */
export function redirectFor(status: AuthStatus, segments: readonly string[]): Href | null {
  const [group, page] = segments;
  const inAuth = group === '(auth)';
  // A reset link works whatever state the device is in.
  if (inAuth && page === 'reset') return null;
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
 * 403 with a token → re-fetch /api/me, never sign out.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { t } = useTheme();
  const status = useAuth((s) => s.status);
  const segments = useSegments();
  const router = useRouter();
  const navReady = useRootNavigationState()?.key != null;

  useEffect(() => {
    const offUnauthorized = onUnauthorized(() => void expireSession());
    const offForbidden = onForbidden(() => handleForbidden());
    void refreshAuth();
    return () => {
      offUnauthorized();
      offForbidden();
    };
  }, []);

  const target = redirectFor(status, segments);
  useEffect(() => {
    if (navReady && target) router.replace(target);
  }, [navReady, target, router]);

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {children}
      {status === 'unreachable' ? (
        <View style={StyleSheet.absoluteFill}>
          <Unreachable />
        </View>
      ) : status === 'loading' || target ? (
        // Cover the stale route until the redirect lands (no flash of tabs).
        <View style={[StyleSheet.absoluteFill, { backgroundColor: t.bg }]} testID="auth-gate-cover" />
      ) : null}
    </View>
  );
}
