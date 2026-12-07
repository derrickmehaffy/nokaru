import { useLocalSearchParams, useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { SessionReview } from '@/features/gym/SessionReview';

/**
 * A saved gym session's review (read-only). From History it has Back; after Finish the gym day
 * opens it with `?done=1`, which adds Done (back to Move, as the "Session saved" card did).
 */
export default function SessionReviewRoute() {
  const db = useDb();
  const router = useRouter();
  const { clientId, done } = useLocalSearchParams<{ clientId: string; done?: string }>();
  const onDone = done === '1' ? () => (router.canGoBack() ? router.back() : router.replace('/move')) : undefined;
  return <SessionReview db={db} clientId={String(clientId)} onDone={onDone} />;
}
