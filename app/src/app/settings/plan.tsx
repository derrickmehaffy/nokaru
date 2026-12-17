import { useLocalSearchParams } from 'expo-router';

import { TrainingPlanScreen } from '@/features/gym/TrainingPlanScreen';

/** Settings › Gym › Your plan › a plan, read-only (training-plans.md §7). `id` is the plan's clientId. */
export default function Plan() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  return <TrainingPlanScreen clientId={typeof id === 'string' ? id : ''} />;
}
