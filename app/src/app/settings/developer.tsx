import { Redirect } from 'expo-router';

import { DeveloperScreen } from '@/features/settings/DeveloperScreen';
import { useDevOptions } from '@/state/devOptions';

/** Only after the 7 taps on About's version row: deep links and pushes land on About otherwise. */
export default function Developer() {
  const unlocked = useDevOptions((s) => s.unlocked);
  if (!unlocked) return <Redirect href="/settings/about" />;
  return <DeveloperScreen />;
}
