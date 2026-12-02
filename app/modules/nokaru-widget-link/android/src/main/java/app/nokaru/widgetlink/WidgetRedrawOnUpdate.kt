package app.nokaru.widgetlink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.reactnativeandroidwidget.RNWidgetJsCommunication

/**
 * Redraws the quick-log widget right after an app update (QA 1, 1.5 pre-release, follow-up 1).
 *
 * An update stops the app (killDueToPackageUpdate), which cancels its PendingIntents, including
 * the ones behind the widget's buttons. Until the widget is drawn again its buttons are dead, and
 * a tap on a widget of a stopped app isn't delivered as a click at all: the system only sends the
 * widget an update. So the first tap after an update did nothing, and the next one (on the fresh
 * drawing) worked. AppWidgetService usually sends that update itself after an update, but not
 * always; this makes sure: on MY_PACKAGE_REPLACED (a protected broadcast only the system sends, to
 * this app only) every quick-log widget is redrawn, which gives its buttons new PendingIntents
 * before the user reaches for them.
 *
 * Not exported, no permission. The draw is the library's usual WIDGET_UPDATE task (src/features/
 * widget/task.tsx), which reads only the widget store.
 */
class WidgetRedrawOnUpdate : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (!RedrawOnUpdate.wants(intent.action)) return
    try {
      RNWidgetJsCommunication.requestWidgetUpdate(context, QuickLogWidget.NAME)
    } catch (_: RuntimeException) {
      // No widget, or WorkManager unavailable: the system's own update still redraws it.
    }
  }
}

/** Which broadcasts redraw the widget. Pure, so it's unit-tested (WidgetClickPolicyTest). */
object RedrawOnUpdate {
  /** Intent.ACTION_MY_PACKAGE_REPLACED. */
  const val MY_PACKAGE_REPLACED = "android.intent.action.MY_PACKAGE_REPLACED"

  fun wants(action: String?): Boolean = action == MY_PACKAGE_REPLACED
}

/** The widget's name as the library knows it (the receiver's simple name, QuickLog). */
object QuickLogWidget {
  const val NAME = "QuickLog"
}
