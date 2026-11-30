import { useLocalSearchParams } from 'expo-router';

import { GymDetailScreen } from '@/features/gyms/GymDetailScreen';
import { useIsWide } from '@/ui/layout';

export default function GymDetailRoute() {
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  return <GymDetailScreen clientId={typeof clientId === 'string' ? clientId : null} embedded={useIsWide()} />;
}
