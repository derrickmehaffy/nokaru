package app.nokaru.widgetlink

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference

/**
 * Lets JS read the widget extras of the intent that opened (or last re-opened) MainActivity. Reads
 * and clears only: no listeners, no permissions. The launch intent is the activity's own; after an
 * onNewIntent (the app was already open) the new intent replaces it, so a link from any other app
 * clears a widget tap that came before it. A new intent counts only for the activity it was
 * delivered to: a later activity (the old one finished) reads its own launch intent.
 */
class WidgetLinkModule : Module() {
  private class Delivered(val activity: WeakReference<Activity>, val intent: Intent)

  @Volatile private var delivered: Delivered? = null

  private fun latest(): Intent? {
    val activity = appContext.currentActivity ?: return null
    val d = delivered
    return if (d != null && d.activity.get() === activity) d.intent else activity.intent
  }

  override fun definition() = ModuleDefinition {
    Name("NokaruWidgetLink")

    Function("peekLaunch") {
      try {
        WidgetLinks.readLaunch(latest(), SystemClock.elapsedRealtime())
      } catch (_: RuntimeException) {
        null
      }
    }

    Function("clearLaunch") {
      try {
        WidgetLinks.strip(latest())
      } catch (_: RuntimeException) {
        // Nothing to clear.
      }
      Unit
    }

    OnNewIntent { intent ->
      val activity = appContext.currentActivity
      delivered = if (activity != null) Delivered(WeakReference(activity), intent) else null
    }

    OnActivityDestroys {
      delivered = null
    }
  }
}
