import { useEffect, useSyncExternalStore } from 'react';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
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

import { useSettings } from '@/state/settings';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

void SplashScreen.preventAutoHideAsync();

function ThemedStack() {
  const { t, scheme } = useTheme();
  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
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
  const fontsDone = loaded || error != null;
  const ready = fontsDone && hydrated;

  useEffect(() => {
    if (error) console.warn('Font load failed; falling back to system fonts', error);
  }, [error]);

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;
  return (
    <ThemeProvider>
      {/* Slot: db provider arrives with B1; the auth gate (group C) wraps here. */}
      <ThemedStack />
    </ThemeProvider>
  );
}
