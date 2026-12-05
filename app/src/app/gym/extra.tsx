import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';

import { ExtraScreen } from '@/features/gym/ExtraScreen';

/**
 * The optional core and stretch extra, full screen over the tabs: pushed from the gym day's row
 * after the finisher (`?from=day`) or from Move (`?from=move`). Its own route, so the system Back,
 * Stop here and the end screen's Back all pop it and the screen it came from is as it was (the gym
 * day stays mounted under it, its session untouched). Keep-awake follows focus, as on the gym day.
 */
export default function ExtraRoute() {
  const router = useRouter();
  const focused = useIsFocused();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/move'));
  return <ExtraScreen from={from === 'day' ? 'day' : 'move'} onLeave={leave} keepAwake={focused} />;
}
