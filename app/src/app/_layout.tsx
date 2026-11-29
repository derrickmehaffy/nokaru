import { useEffect, useMemo, useSyncExternalStore } from 'react';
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
import { DbProvider, getAppDb, useDbMigrations } from '@/data/DbProvider';
import { catchUpGymRekeys } from '@/features/gym/gymToday';
import { clearStaleRestCountdown } from '@/features/gym/restAlerts';
// Registers the gyms feature's first-pull step with core sync (side effect).
import '@/features/gyms/syncHooks';
import { DevServerFrame } from '@/features/settings/ui';
import { useSettings } from '@/state/settings';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { SystemBars } from '@/ui/SystemBars';

void SplashScreen.preventAutoHideAsync();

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
  const fontsDone = loaded || error != null;
  const ready = fontsDone && hydrated && (dbReady || dbError != null);
  // Only used once migrations have run (the gate renders after `ready`).
  const accountGuard = useMemo(() => createAccountGuard(getAppDb()), []);

  // A countdown left by an app swiped away mid-rest never lingers (gym/restAlerts.tsx).
  useEffect(() => {
    if (hydrated && dbReady) clearStaleRestCountdown();
  }, [hydrated, dbReady]);

  // A gym re-key whose follow-up a kill interrupted (data/rekeyMap): the draft, trip and
  // pick follow it before any screen reads them.
  useEffect(() => {
    if (dbReady) catchUpGymRekeys(getAppDb());
  }, [dbReady]);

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
          <AuthGate accountGuard={accountGuard}>
            <ThemedStack />
          </AuthGate>
        </DevServerFrame>
        <MemberSync />
      </DbProvider>
    </ThemeProvider>
  );
}
