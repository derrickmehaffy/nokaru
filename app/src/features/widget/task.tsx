/**
 * The widgets' headless task: Android asks for a draw when a widget is added, resized or updated
 * (the quick-log widget, and the "left today" widget, #951). It reads only the widget store (mode and token), never the database or the network.
 * Taps don't come here: the receiver (modules/nokaru-widget-link, QuickLog.kt) opens the app
 * itself; any other click payload is ignored and the widget is just redrawn.
 */
import { registerWidgetConfigurationScreen, registerWidgetTaskHandler, type WidgetTaskHandler } from 'react-native-android-widget';

import { LEFT_TODAY_WIDGET, renderLeftToday } from './LeftTodayWidget';
import { leftViewNow } from './leftTodayDraw';
import { writeLeftChoice } from './leftToday';
import { LeftTodayConfig } from './LeftTodayConfig';
import { QUICK_LOG_WIDGET, renderQuickLog } from './QuickLogWidget';
import { widgetDrawState } from './store';

export const quickLogTaskHandler: WidgetTaskHandler = async ({ widgetInfo, widgetAction, renderWidget }) => {
  // The "left today" widget (#951): its number from the stored snapshot; its choice goes with it
  if (widgetInfo.widgetName === LEFT_TODAY_WIDGET) {
    if (widgetAction === 'WIDGET_DELETED') writeLeftChoice(widgetInfo.widgetId, null);
    else renderWidget(renderLeftToday(leftViewNow(widgetInfo.widgetId)));
    return;
  }
  if (widgetInfo.widgetName !== QUICK_LOG_WIDGET || widgetAction === 'WIDGET_DELETED') return;
  renderWidget(
    renderQuickLog({
      ...widgetDrawState(),
      width: widgetInfo.width,
      height: widgetInfo.height,
      fontScale: widgetInfo.screenInfo?.fontScale,
    }),
  );
};

export function registerQuickLogTask(): void {
  registerWidgetTaskHandler(quickLogTaskHandler);
  // The "left today" widget's choice, asked when it is placed (and on a long-press reconfigure)
  registerWidgetConfigurationScreen(LeftTodayConfig);
}
