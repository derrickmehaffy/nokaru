package app.nokaru.widgetlink

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference
import java.util.UUID

/**
 * Lets JS read the widget extras of the intent that opened (or last re-opened) MainActivity, and
 * an id for the launch intent (launchKey). Reads, clears and stamps that id only: no listeners, no
 * permissions. The launch intent is the activity's own; after an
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

    // An id for the intent that started the current activity (its launch link): the same after a
    // recreate, new for each new launch (LaunchKeys). Null with no activity.
    Function("launchKey") {
      try {
        val intent = appContext.currentActivity?.intent ?: return@Function null
        val (id, fresh) = LaunchKeys.resolve(intent.getStringExtra(LaunchKeys.EXTRA_LAUNCH_ID)) {
          UUID.randomUUID().toString()
        }
        if (fresh) intent.putExtra(LaunchKeys.EXTRA_LAUNCH_ID, id)
        id
      } catch (_: RuntimeException) {
        null
      }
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
