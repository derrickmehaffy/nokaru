import { useLocalSearchParams } from 'expo-router';

import { HistoryScreen } from '@/features/history/HistoryScreen';

/** A past day in History (`YYYY-MM-DD`). */
export default function HistoryDayRoute() {
  const { date } = useLocalSearchParams<{ date: string }>();
  return <HistoryScreen date={String(date)} />;
}
