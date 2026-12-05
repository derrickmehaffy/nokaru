/**
 * The quick-log widget's headless task: Android asks for a draw when the widget is added, resized
 * or updated. It reads only the widget store (mode and token), never the database or the network.
 * Taps don't come here: the receiver (modules/nokaru-widget-link, QuickLog.kt) opens the app
 * itself; any other click payload is ignored and the widget is just redrawn.
 */
import { registerWidgetTaskHandler, type WidgetTaskHandler } from 'react-native-android-widget';

import { QUICK_LOG_WIDGET, renderQuickLog } from './QuickLogWidget';
import { widgetDrawState } from './store';

export const quickLogTaskHandler: WidgetTaskHandler = async ({ widgetInfo, widgetAction, renderWidget }) => {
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
}
