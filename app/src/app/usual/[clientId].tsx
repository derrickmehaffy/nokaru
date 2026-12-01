import { useLocalSearchParams } from 'expo-router';

import { UsualEditScreen } from '@/features/usuals/UsualEditScreen';

/** One usual: its name and amounts (meal-finetune.md §D). */
export default function UsualEdit() {
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  return <UsualEditScreen clientId={String(clientId)} />;
}
