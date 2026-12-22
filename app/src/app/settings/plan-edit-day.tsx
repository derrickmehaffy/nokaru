import { useLocalSearchParams } from 'expo-router';

import { PlanDayEditorScreen } from '@/features/gym/PlanDayEditor';

/** Settings › … › the plan editor › a day (training-plans.md §7a). `key` is the day's key in the open draft. */
export default function PlanEditDay() {
  const { key } = useLocalSearchParams<{ key?: string | string[] }>();
  return <PlanDayEditorScreen dayKey={typeof key === 'string' ? key : ''} />;
}
