/**
 * Drawing the "left today" widget (#951) from what's stored: the widget mode (signed in), the
 * profile's eating-disorder setting, the per-widget choice and today's snapshot. Used by the
 * headless task and by the app's redraw; never reads the database or the network.
 */
import { requestWidgetUpdate } from 'react-native-android-widget';

import { now } from '@/data/clock';
import { foodIdeasHidden } from '@/features/foods/foodIdeas';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { localDateOf } from '@nokaru/shared';

import { LEFT_TODAY_WIDGET, leftView, renderLeftToday, type LeftView } from './LeftTodayWidget';
import { leftForToday, readLeftChoice } from './leftToday';
import { readWidgetMode } from './store';

/** What widget `widgetId` shows now. */
export function leftViewNow(widgetId: number): LeftView {
  const profile = useProfile.getState().profile;
  // Today's date as Today works it out: the profile's zone, else the phone's
  const today = localDateOf(new Date(now()), profile?.timezone ?? deviceTimeZone());
  return leftView({
    ready: readWidgetMode() === 'ready',
    hidden: foodIdeasHidden(profile),
    choice: readLeftChoice(widgetId),
    left: leftForToday(today),
  });
}

/** Redraws every placed "left today" widget. Never throws (none placed: nothing). */
export async function updateLeftTodayWidgets(): Promise<void> {
  try {
    await requestWidgetUpdate({ widgetName: LEFT_TODAY_WIDGET, renderWidget: ({ widgetId }) => renderLeftToday(leftViewNow(widgetId)) });
  } catch (e) {
    console.warn('widget: could not update the left-today widget', e instanceof Error ? e.name : 'error');
  }
}
