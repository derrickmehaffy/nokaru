import { useLocalSearchParams } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { ActivitySummary } from '@/features/activity/ActivitySummary';

/** A saved ad-hoc workout's summary (read-only), from Move's Recent workouts and History's day. */
export default function ActivitySummaryRoute() {
  const db = useDb();
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  return <ActivitySummary db={db} clientId={String(clientId)} />;
}
