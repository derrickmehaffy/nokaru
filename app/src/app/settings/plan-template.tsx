import { useLocalSearchParams } from 'expo-router';

import { PlanTemplateScreen } from '@/features/gym/PlanLibraryScreen';

/** Settings › … › Plan library › a plan (training-plans.md §7). `id` is the template's id. */
export default function PlanTemplate() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  return <PlanTemplateScreen id={typeof id === 'string' ? id : ''} />;
}
