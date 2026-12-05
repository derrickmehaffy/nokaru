import { useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { PlanPreview } from '@/features/gym';
import { requestStart } from '@/features/gym/sessionStart';

/**
 * The plan preview (4a), full screen over the tabs like the gym day. Read only: Start session
 * replaces it with the gym day, which creates the session exactly as Move's Start does. With a
 * session open, or before the readiness check is cleared, the gym day takes over (it is the plan,
 * or runs the check).
 */
export default function GymPlanRoute() {
  const db = useDb();
  const router = useRouter();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/move'));
  return (
    <PlanPreview
      db={db}
      onStart={() => {
        requestStart();
        router.replace('/gym/day');
      }}
      onBack={back}
      onUnavailable={() => router.replace('/gym/day')}
      onAddGym={() => router.push('/settings/gyms/add')}
    />
  );
}
