import { useIsFocused, useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { InclineWalkScreen } from '@/features/gym';

/**
 * The bonus incline walk (from the Move card, week 5+), full screen over the tabs. The screen
 * wraps itself in the readiness gate. Keep-awake follows focus, like the gym day.
 */
export default function InclineWalkRoute() {
  const db = useDb();
  const router = useRouter();
  const focused = useIsFocused();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/move'));
  return <InclineWalkScreen db={db} onDone={leave} keepAwake={focused} />;
}
