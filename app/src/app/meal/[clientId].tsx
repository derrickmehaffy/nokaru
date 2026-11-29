import { useLocalSearchParams } from 'expo-router';

import { MealDetailScreen } from '@/features/meal/MealDetailScreen';

/** Meal detail / edit (task D2). */
export default function MealDetail() {
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  return <MealDetailScreen clientId={String(clientId)} />;
}
