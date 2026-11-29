import { useLocalSearchParams } from 'expo-router';

import { GymHoursScreen } from '@/features/gyms/HoursEditor';
import { useIsWide } from '@/ui/layout';

export default function GymHoursRoute() {
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  return <GymHoursScreen clientId={typeof clientId === 'string' ? clientId : null} embedded={useIsWide()} />;
}
