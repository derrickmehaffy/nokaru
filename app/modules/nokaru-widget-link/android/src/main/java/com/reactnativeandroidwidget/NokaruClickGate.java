package com.reactnativeandroidwidget;

import android.content.Context;
import android.content.Intent;

/**
 * Nokaru's bridge to react-native-android-widget 0.26.0's package-private size checks, so the
 * quick-log receiver (app.nokaru.widgetlink.QuickLog) handles its own tap exactly as
 * RNWidgetProvider.onReceive handles the library's: a tap that arrives before the launcher's
 * size is known, or on overlays drawn for an older size, is swallowed (redrawn instead), because
 * the picture and the hit areas may disagree. Mirrors RNWidgetProvider.onReceive; re-check it on
 * any library upgrade (the version is pinned in package.json).
 */
public final class NokaruClickGate {
    private NokaruClickGate() {}

    /** True when the tap must not run its action. */
    public static boolean consumeStaleTap(Context context, String widgetName, int widgetId, Intent intent) {
        if (RNWidgetSizing.correct(context, widgetId, intent)) {
            RNWidgetSizing.updateStoredSize(context, widgetId);
            RNWidgetJsCommunication.startBackgroundTask(
                context,
                RNWidgetJsCommunication.buildData(context, widgetName, widgetId, "WIDGET_RESIZED")
            );
            return true;
        }
        return RNWidgetSizing.hasOutdatedSize(context, widgetId, intent);
    }
}
