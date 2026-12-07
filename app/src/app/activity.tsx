import { Redirect, useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { ActivityScreen } from '@/features/activity/ActivityScreen';
import { loadActivityDraft } from '@/features/activity/timer';
import { useAppConfig } from '@/features/appConfig/appConfig';

/**
 * An ad-hoc workout (1.4.0): the type tiles, the live screen, then the summary. Only with the
 * server's `activities` flag; a workout already in progress is always reachable.
 */
export default function ActivityRoute() {
  const db = useDb();
  const router = useRouter();
  const on = useAppConfig((s) => s.activities);
  if (!on && !loadActivityDraft()) return <Redirect href="/" />;
  return <ActivityScreen db={db} onDone={() => (router.canGoBack() ? router.back() : router.replace('/'))} />;
}
