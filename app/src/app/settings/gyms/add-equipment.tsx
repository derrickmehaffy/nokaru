import { AddEquipmentScreen } from '@/features/gyms/EquipmentScreens';
import { useIsWide } from '@/ui/layout';

export default function AddEquipmentRoute() {
  return <AddEquipmentScreen embedded={useIsWide()} />;
}
