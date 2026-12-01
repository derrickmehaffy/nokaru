import { useLocalSearchParams } from 'expo-router';

import { FoodEditScreen } from '@/features/foods/FoodEditScreen';

/** One of My foods: change or delete it. */
export default function FoodEdit() {
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  return <FoodEditScreen clientId={String(clientId)} />;
}
