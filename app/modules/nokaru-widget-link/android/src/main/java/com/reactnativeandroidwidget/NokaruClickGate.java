package com.reactnativeandroidwidget;

import android.content.Context;
import android.content.Intent;

/**
 * Nokaru's bridge to react-native-android-widget 0.26.0's package-private size checks, for the
 * quick-log receiver (app.nokaru.widgetlink.QuickLog). The library swallows a tap whose size is
 * stale (the first tap after placing or resizing) and only redraws; we run the same checks but the
 * receiver still opens the app (single tap = single action), untrusted, and asks for the redraw
 * here. Mirrors RNWidgetProvider.onReceive; re-check it on any library upgrade (version pinned).
 */
public final class NokaruClickGate {
    private NokaruClickGate() {}

    /**
     * Corrects the stored size from the tap's bounds (the library's own measurement). True when it
     * changed: the picture and the hit areas were drawn for another size.
     */
    public static boolean correctSize(Context context, int widgetId, Intent intent) {
        if (!RNWidgetSizing.correct(context, widgetId, intent)) return false;
        RNWidgetSizing.updateStoredSize(context, widgetId);
        return true;
    }

    /** True when the tap's overlays were drawn for a size other than the current one. */
    public static boolean isOutdated(Context context, int widgetId, Intent intent) {
        return RNWidgetSizing.hasOutdatedSize(context, widgetId, intent);
    }

    /** Asks JS to redraw the widget at its current size (the library's WIDGET_RESIZED task). */
    public static void requestRedraw(Context context, String widgetName, int widgetId) {
        RNWidgetJsCommunication.startBackgroundTask(
            context,
            RNWidgetJsCommunication.buildData(context, widgetName, widgetId, "WIDGET_RESIZED")
        );
    }
}
