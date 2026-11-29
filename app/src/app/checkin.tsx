import { useCallback, useEffect } from 'react';
import { Redirect, Stack, useCanGoBack, useRouter, type Href } from 'expo-router';

import { useAuth } from '@/auth/state';
import { useDb } from '@/data/DbProvider';
import { CheckInSheet } from '@/features/checkin/CheckInSheet';
import { CHECKIN_UI_ENABLED } from '@/features/checkin/flags';

/**
 * The weekly check-in (opened from the Monday banner on Today): a modal route over Today, a
 * full-height sheet on the cover and a dialog over the right side at 752 dp (CheckInSheet).
 * With the check-in UI off (flags.ts) the route only leads back to Today.
 *
 * It is never the first screen of the stack: a first-screen `transparentModal` is rendered as a
 * card (expo-router warns). Opened directly (a deep link, or the app's first screen), Today is
 * put in its place and the check-in opened over it, as from the banner. Scoped to this route on
 * purpose: a root `unstable_settings.anchor` would also put Today under every other deep link
 * (the email links work signed out).
 *
 * Only a member's check-in is re-anchored: signed out, pending or still loading, the route renders
 * nothing and the auth gate redirects (Today is never put under the sign-in screens).
 */
export default function CheckInRoute() {
  if (!CHECKIN_UI_ENABLED) return <Redirect href="/" />;
  return <CheckInModal />;
}

function CheckInModal() {
  const router = useRouter();
  const first = !useCanGoBack();
  const member = useAuth((s) => s.status) === 'member';
  useEffect(() => {
    if (!first || !member) return;
    router.replace('/');
    router.push('/checkin' as Href);
  }, [first, member, router]);
  if (first || !member) return null;
  return <CheckInOverToday />;
}

function CheckInOverToday() {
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
