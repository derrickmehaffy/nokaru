import { Redirect, useLocalSearchParams } from 'expo-router';

import { parseWidgetAction, WIDGET_ACTION_SCREEN } from '@/features/widget/links';

/**
 * `nokaru://today?…` (the quick-log widget's links): expo-router reads the link's host as the path,
 * so this is `/today`. It replaces itself with the Today tab (`/`), passing on only a whitelisted
 * Today action (meal, water, weight); every other param is dropped. Today's owners handle the
 * action; with none, Today just opens.
 */
export default function TodayLink() {
  const action = parseWidgetAction(useLocalSearchParams());
  return action && WIDGET_ACTION_SCREEN[action] === 'today' ? (
    <Redirect href={{ pathname: '/', params: { action } }} />
  ) : (
    <Redirect href="/" />
  );
}
