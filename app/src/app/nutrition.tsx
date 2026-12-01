import { useLocalSearchParams } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { isDate, isPeriod } from '@/features/nutrition/logic';
import { NutritionScreen } from '@/features/nutrition/NutritionScreen';

/** Nutrition details: `/nutrition?period=day|week|month&date=YYYY-MM-DD` (both optional; bad values fall back). */
export default function NutritionRoute() {
  const db = useDb();
  const { period, date } = useLocalSearchParams<{
    period?: string;
    date?: string;
  }>();
  // Keyed on the link's values: a new link to an open page starts it there
  return <NutritionScreen key={`${String(period)}|${String(date)}`} db={db} initialPeriod={isPeriod(period) ? period : 'day'} initialDate={isDate(date) ? date : undefined} />;
}
