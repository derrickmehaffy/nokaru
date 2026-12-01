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
 * A tap with the widget's action ([WidgetLinks.CLICK_ACTION]) opens the app here, at once (an
 * activity can only be started from a widget tap while the tap is being delivered), with the token
 * as an intent extra. The library's own size check runs first and may swallow the tap, as it does
 * for its own actions. Everything else (updates, resizes, OPEN_APP) is the library's.
 */
class QuickLog : RNWidgetProvider() {
  override fun onReceive(context: Context, intent: Intent) {
    val click = intent.action == context.packageName + ".WIDGET_CLICK" &&
      intent.getStringExtra("clickAction") == WidgetLinks.CLICK_ACTION
    if (!click) {
      super.onReceive(context, intent)
      return
    }
    val widgetId = intent.getIntExtra("widgetId", -1)
    if (NokaruClickGate.consumeStaleTap(context, javaClass.simpleName, widgetId, intent)) return
    WidgetLinks.open(context, intent.getBundleExtra("clickActionData"))
  }
}
