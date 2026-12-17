import { useEffect, useState } from 'react';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { GymDayScreen } from '@/features/gym';
import { repeatRequestOf } from '@/features/gym/repeat';
import { clearStartRequest, startRequested } from '@/features/gym/sessionStart';

/**
 * The gym day, full screen over the tabs. GymDayScreen wraps itself in the
 * readiness gate (first-time check, held screen). Keep-awake follows focus: it is
 * held only while this route is the focused screen and released on blur and unmount.
 *
 * Only a Start tap starts a session (sessionStart.ts: Move's Start, the plan preview's Start
 * session, Do this again). Opened without one (a link, a reminder, a widget) and with no session in
 * progress, it shows the plan preview and creates nothing until its Start session; a session in
 * progress resumes. At Start, the notification ask comes before the sets (never over a set).
 */
export default function GymDayRoute() {
  const db = useDb();
  const router = useRouter();
  const focused = useIsFocused();
  // "Do this again" (startRepeat): the saved session to repeat and the fill, when no session is open.
  const repeat = repeatRequestOf(useLocalSearchParams<{ repeat?: string; fill?: string }>());
  // Read once as the route opens, then cleared: a later link never inherits this tap.
  const [start] = useState(() => startRequested());
  useEffect(() => clearStartRequest(), []);
  // "Add a lift" only while the server takes added lifts (app-config `liftLibrary`, gym.md "App switch")
  const liftLibrary = useAppConfig((c) => c.liftLibrary);
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/move'));
  return (
    <GymDayScreen
      db={db}
      onDone={leave}
      // The saved session's review replaces the gym day (Done there leaves as the summary did)
      onSaved={(clientId) => router.replace(`/history/session/${clientId}?done=1`)}
      keepAwake={focused}
      focused={focused}
      repeat={repeat}
      start={start}
      askNotifications
      onAddGym={() => router.push('/settings/gyms/add')}
      onOpenGymEquipment={(clientId) => router.push(`/settings/gyms/${clientId}/equipment`)}
      // The optional core and stretch extra: its own route over the gym day, which stays as it is.
      onOpenExtra={() => router.push('/gym/extra?from=day')}
      canAddLift={liftLibrary}
    />
  );
}
