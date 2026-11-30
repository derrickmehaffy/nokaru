import { useLocalSearchParams } from 'expo-router';

import { GymEquipmentScreen } from '@/features/gyms/EquipmentScreens';
import { useIsWide } from '@/ui/layout';

export default function GymEquipmentRoute() {
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  return <GymEquipmentScreen clientId={typeof clientId === 'string' ? clientId : null} embedded={useIsWide()} />;
}
