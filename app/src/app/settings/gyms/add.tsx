import { AddGymScreen } from '@/features/gyms/AddGymScreen';
import { useIsWide } from '@/ui/layout';

export default function AddGymRoute() {
  return <AddGymScreen embedded={useIsWide()} />;
}
