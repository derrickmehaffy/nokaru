import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import {
  SpaceGrotesk_500Medium,
  SpaceGrotesk_600SemiBold,
  SpaceGrotesk_700Bold,
} from '@expo-google-fonts/space-grotesk';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from '@expo-google-fonts/inter';
import {
  MaterialSymbolsRounded_400Regular,
  MaterialSymbolsRounded_400Regular_Filled,
} from '@expo-google-fonts/material-symbols-rounded';

import { createAccountGuard } from '@/auth/accountGuard';
import { AuthGate } from '@/auth/gate';
import { MemberSync } from '@/auth/memberSync';
import { useAuth } from '@/auth/state';
import { now } from '@/data/clock';
import { DbProvider, getAppDb, useDbMigrations } from '@/data/DbProvider';
import { installWorkoutNotification } from '@/features/activity/notificationWatcher';
import { installWorkoutImports } from '@/features/activity/import';
import { installWorkoutRereads } from '@/features/activity/rereads';
import { installGymHeartRate } from '@/features/gym/hrRereads';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { catchUpGymRekeys } from '@/features/gym/gymToday';
import { clearStaleRestCountdown } from '@/features/gym/restAlerts';
import { installLeftTodaySync } from '@/features/widget/leftTodaySync';
import { installWidgetSync } from '@/features/widget/store';
import { sweepShareDir } from '@/features/share/shareCard';
import { sweepPickedCopy } from '@/features/gym/import/pickFile';
// Registers the gyms feature's first-pull step with core sync (side effect).
import '@/features/gyms/syncHooks';
import { DevServerFrame } from '@/features/settings/ui';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useSettings } from '@/state/settings';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { SystemBars } from '@/ui/SystemBars';

void SplashScreen.preventAutoHideAsync();

/**
 * Developer fixtures for the cover-screen screenshots: __DEV__ only. Required at module level behind
 * `__DEV__ ? … : null`, the form the release build strips (an early-return `if (!__DEV__)` left the
 * module in the bundle); scripts/check-release-bundle.sh checks the built release bundle.
 */
const installDevFixtures: (() => () => void) | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/features/devFixtures/listen') as typeof import('@/features/devFixtures/listen')).installDevFixtures
  : null;

function useDevFixtures() {
  useEffect(() => installDevFixtures?.(), []);
}

function ThemedStack() {
  const { t } = useTheme();
  return (
    <>
      <SystemBars />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }} />
    </>
  );
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceGrotesk_500Medium,
    SpaceGrotesk_600SemiBold,
    SpaceGrotesk_700Bold,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    MaterialSymbolsRounded_400Regular,
    MaterialSymbolsRounded_400Regular_Filled,
  });
  const hydrated = useSyncExternalStore(
    useSettings.persist.onFinishHydration,
    () => useSettings.persist.hasHydrated(),
  );
  const { ready: dbReady, error: dbError } = useDbMigrations();
  useDevFixtures();
  // A gym re-key whose follow-up a kill interrupted (data/rekeyMap) is caught up once the
  // database is ready and BEFORE the tree renders: the draft, the trip and the pick are
  // translated outside any render, so no screen reads (or renders over) a stale clientId.
  const [caughtUp, setCaughtUp] = useState(false);
  useEffect(() => {
    if (!dbReady) return;
    let live = true;
    // A microtask after the commit: never inside a render, and the flag is set from a callback.
    void Promise.resolve().then(() => {
      catchUpGymRekeys(getAppDb());
      if (live) setCaughtUp(true);
    });
    return () => {
      live = false;
    };
  }, [dbReady]);
  const fontsDone = loaded || error != null;
  const ready = fontsDone && hydrated && ((dbReady && caughtUp) || dbError != null);
  // Only used once migrations have run (the gate renders after `ready`).
  const accountGuard = useMemo(() => createAccountGuard(getAppDb()), []);

  // The quick-log widget follows the auth status: actions when signed in with a profile, else
  // "Open Nokaru to get started" (features/widget/store.ts).
  useEffect(
    () =>
      installWidgetSync(
        (listener) => useAuth.subscribe((s, prev) => s.status !== prev.status && listener(s.status)),
        useAuth.getState().status,
      ),
    [],
  );

  // The ad-hoc workout's ongoing notification follows the app to the background from any screen.
  useEffect(() => installWorkoutNotification(), []);
  // A share card left behind by a crash mid-share (features/share/shareCard.ts): deleted at start
  useEffect(() => sweepShareDir(), []);
  // #955: a picked export's cache copy a crash left behind (Security: never kept)
  useEffect(() => sweepPickedCopy(), []);
  // The "left today" widget's numbers follow meals and the profile from any screen (#951)
  useEffect(() => {
    if (!dbReady) return undefined;
    return installLeftTodaySync(getAppDb());
  }, [dbReady]);
  // Workouts saved before the band synced get their Health Connect numbers on a later foreground.
  useEffect(() => {
    if (!dbReady) return undefined;
    return installWorkoutRereads(getAppDb(), now, () => useAppConfig.getState().activities);
  }, [dbReady]);
  // A gym session's heart rate (design goal 6), once the band's app has written it.
  useEffect(() => {
    if (!dbReady) return undefined;
    return installGymHeartRate(getAppDb(), now, () => useAppConfig.getState().activities);
  }, [dbReady]);
  // Other apps' workouts from Health Connect, once the user turns it on (Settings › Health Connect).
  useEffect(() => {
    if (!dbReady) return undefined;
    return installWorkoutImports(
      getAppDb(),
      now,
      () => useProfile.getState().profile?.timezone ?? deviceTimeZone(),
      () => useAppConfig.getState().activities,
    );
  }, [dbReady]);

  // A countdown left by an app swiped away mid-rest never lingers (gym/restAlerts.tsx).
  useEffect(() => {
    if (hydrated && dbReady) clearStaleRestCountdown();
  }, [hydrated, dbReady]);

  useEffect(() => {
    if (error) console.warn('Font load failed; falling back to system fonts', error);
  }, [error]);

  useEffect(() => {
    if (dbError) console.error('Database migration failed', dbError);
  }, [dbError]);

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;
  if (dbError) {
    // Never render the app over a database that failed to migrate.
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Text>{"Couldn't open local data"}</Text>
      </View>
    );
  }
  return (
    <ThemeProvider>
      <DbProvider>
        <DevServerFrame>
          {/* Every AdaptiveSheet is drawn here, above the app, and is modal for screen readers. */}
          <SheetRoot>
            <AuthGate accountGuard={accountGuard}>
              <ThemedStack />
            </AuthGate>
          </SheetRoot>
        </DevServerFrame>
        <MemberSync />
      </DbProvider>
    </ThemeProvider>
  );
}
