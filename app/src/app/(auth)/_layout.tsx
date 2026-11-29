import { Stack } from 'expo-router';

import { useTheme } from '@/theme/ThemeProvider';

/** Sign-in, sign-up, pending, reset and code screens: headerless, themed. */
export default function AuthStackLayout() {
  const { t } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }} />;
}
