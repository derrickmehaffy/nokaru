import { useIsFocused, useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { GymDayScreen } from '@/features/gym';

/**
 * The gym day, full screen over the tabs. GymDayScreen wraps itself in the
 * readiness gate (first-time check, held screen). Keep-awake follows focus: it is
 * held only while this route is the focused screen and released on blur and unmount.
 */
export default function GymDayRoute() {
  const db = useDb();
  const router = useRouter();
  const focused = useIsFocused();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/move'));
  return (
    <GymDayScreen
      db={db}
      onDone={leave}
      // The saved session's review replaces the gym day (Done there leaves as the summary did)
      onSaved={(clientId) => router.replace(`/history/session/${clientId}?done=1`)}
      keepAwake={focused}
      focused={focused}
      onAddGym={() => router.push('/settings/gyms/add')}
      onOpenGymEquipment={(clientId) => router.push(`/settings/gyms/${clientId}/equipment`)}
    />
  );
}
