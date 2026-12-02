package app.nokaru.widgetlink

import android.content.Context
import android.content.Intent
import com.reactnativeandroidwidget.NokaruClickGate
import com.reactnativeandroidwidget.RNWidgetProvider

/**
 * The "Nokaru: quick log" widget's receiver (react-native-android-widget finds it by the class
 * name "QuickLog"; plugins/withQuickLogWidget.js points the manifest's receiver here). Not exported:
 * only the system and this app's own PendingIntents reach it.
 *
 * A tap with the widget's action ([WidgetLinks.CLICK_ACTION]), or the signed-out face's OPEN_APP,
 * always opens the app here, at once (an activity can only be started from a widget tap while the
 * tap is being delivered). The library's size checks run first: a stale tap still opens the app,
 * untrusted, and the widget is redrawn ([WidgetClickPolicy]); the library alone would swallow it.
 * Everything else (updates, resizes) is the library's.
 */
class QuickLog : RNWidgetProvider() {
  override fun onReceive(context: Context, intent: Intent) {
    val clickAction = intent.getStringExtra("clickAction")
    val click = intent.action == context.packageName + ".WIDGET_CLICK" &&
      (clickAction == WidgetLinks.CLICK_ACTION || clickAction == WidgetLinks.OPEN_APP)
    if (!click) {
      super.onReceive(context, intent)
      return
    }
    val widgetId = intent.getIntExtra("widgetId", -1)
    // correctSize first: it records the measured size, as the library does.
    val corrected = NokaruClickGate.correctSize(context, widgetId, intent)
    val outdated = !corrected && NokaruClickGate.isOutdated(context, widgetId, intent)
    val plan = WidgetClickPolicy.plan(corrected, outdated)
    if (plan.open) {
      if (clickAction == WidgetLinks.OPEN_APP) WidgetLinks.openApp(context)
      else WidgetLinks.open(context, intent.getBundleExtra("clickActionData"), plan.trusted)
    }
    if (plan.redraw) NokaruClickGate.requestRedraw(context, javaClass.simpleName, widgetId)
  }
}
