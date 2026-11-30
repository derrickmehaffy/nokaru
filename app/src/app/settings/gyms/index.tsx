import { useDb } from '@/data/DbProvider';
import { gymsCopy } from '@/features/gyms/copy';
import { useGyms } from '@/features/gyms/data';
import { GymDetailScreen } from '@/features/gyms/GymDetailScreen';
import { GymsList } from '@/features/gyms/GymsList';
import { SettingsScreen } from '@/features/settings/ui';
import { useIsWide } from '@/ui/layout';

/** The cover screen shows the list; on the inner screen the list is the layout's left pane, so this pane shows the top gym. */
export default function GymsIndex() {
  return useIsWide() ? <FirstGymDetail /> : <CoverList />;
}

function FirstGymDetail() {
  const first = useGyms(useDb())[0];
  return <GymDetailScreen clientId={first?.clientId ?? null} embedded />;
}

function CoverList() {
  return (
    <GymsList
      frame={({ list, overlay }) => (
        <SettingsScreen title={gymsCopy['gyms.title']} overlay={overlay}>
          {list}
        </SettingsScreen>
      )}
    />
  );
}
