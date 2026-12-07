import { useIsFocused, useRouter } from 'expo-router';

import { DeskBreakScreen } from '@/features/gym/DeskBreakScreen';

/**
 * The desk break, full screen over the tabs, pushed from Move's "Desk break · 2–5 min". Its own route
 * with no params at all: it is only ever opened from Move and always returns there, so there is
 * nothing to choose and nothing to validate (any query on the URL is ignored). Stop here, the end's
 * Back and the system Back pop it; with nothing under it (a cold deep link), they replace it with
 * Move. Keep-awake follows focus, as on the gym day and the extra.
 */
export default function DeskBreakRoute() {
  const router = useRouter();
  const focused = useIsFocused();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/move'));
  return <DeskBreakScreen onLeave={leave} keepAwake={focused} />;
}
