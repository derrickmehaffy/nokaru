import { useCallback } from 'react';
import { Redirect, Stack, useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { CheckInSheet } from '@/features/checkin/CheckInSheet';
import { CHECKIN_UI_ENABLED } from '@/features/checkin/flags';

/**
 * The weekly check-in (opened from the Monday banner on Today): a modal route over Today, a
 * full-height sheet on the cover and a dialog over the right side at 752 dp (CheckInSheet).
 * With the check-in UI off (flags.ts) the route only leads back to Today.
 */
export default function CheckInRoute() {
  if (!CHECKIN_UI_ENABLED) return <Redirect href="/" />;
  return <CheckInModal />;
}

function CheckInModal() {
  const db = useDb();
  const router = useRouter();
  // Later and Done both lead back to Today; Later records nothing
  const close = useCallback(() => (router.canGoBack() ? router.back() : router.replace('/')), [router]);
  return (
    <>
      <Stack.Screen options={{ presentation: 'transparentModal', animation: 'fade', contentStyle: { backgroundColor: 'transparent' } }} />
      <CheckInSheet db={db} onClose={close} />
    </>
  );
}
