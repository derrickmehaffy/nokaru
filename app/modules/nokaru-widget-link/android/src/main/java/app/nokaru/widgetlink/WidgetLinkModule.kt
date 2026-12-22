package app.nokaru.widgetlink

import android.app.Activity
import android.app.Application
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference
import java.util.UUID

/**
 * Lets JS read the widget extras of the intent that opened (or last re-opened) MainActivity, an
 * id for the launch intent (launchKey) and its nokaru:// link (launchUri). Reads, clears and
 * stamps that id only: no permissions. The launch intent is the activity's own; after an
 * onNewIntent (the app was already open) the new intent replaces it, so a link from any other app
 * clears a widget tap that came before it. A new intent counts only for the activity it was
 * delivered to: a later activity (the old one finished) reads its own launch intent.
 *
 * The activity: React Native's current one, or, before React Native has it (it's set on resume),
 * the launcher activity this module saw being created. After an app update the widget task starts
 * the JS runtime with no activity, and the system re-opens the app's task from recents with a
 * plain launcher intent; the first widget tap then reaches that activity as a new intent before
 * React Native resumes it or JS has mounted, so React Native's "url" event has no listener and its
 * initial URL is the launcher intent's (none). JS asks launchUri for the link instead (LaunchUris).
 */
class WidgetLinkModule : Module() {
  private class Delivered(val activity: WeakReference<Activity>, val intent: Intent)

  @Volatile private var delivered: Delivered? = null

  /** The launcher activity seen being created or started, until it's destroyed. */
  @Volatile private var seen: WeakReference<Activity>? = null

  private var callbacks: Application.ActivityLifecycleCallbacks? = null
  private var application: Application? = null

  private fun launchActivity(): Activity? {
    appContext.currentActivity?.let { return it }
    val a = seen?.get() ?: return null
    return if (a.isFinishing || a.isDestroyed) null else a
  }

  private fun latest(): Intent? {
    val activity = launchActivity() ?: return null
    val d = delivered
    return if (d != null && d.activity.get() === activity) d.intent else activity.intent
  }

  private fun watchLaunchActivity() {
    val app = appContext.reactContext?.applicationContext as? Application ?: return
    val launcher = app.packageManager.getLaunchIntentForPackage(app.packageName)?.component?.className
    val cb = object : Application.ActivityLifecycleCallbacks {
      private fun see(activity: Activity) {
        if (LaunchUris.isLaunchActivity(activity.javaClass.name, launcher)) seen = WeakReference(activity)
      }

      override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = see(activity)

      // The module can be created after the activity (a cold start): started still comes after.
      override fun onActivityStarted(activity: Activity) = see(activity)

      override fun onActivityResumed(activity: Activity) = Unit

      override fun onActivityPaused(activity: Activity) = Unit

      override fun onActivityStopped(activity: Activity) = Unit

      override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit

      override fun onActivityDestroyed(activity: Activity) {
        if (seen?.get() === activity) seen = null
      }
    }
    app.registerActivityLifecycleCallbacks(cb)
    application = app
    callbacks = cb
  }

  override fun definition() = ModuleDefinition {
    Name("NokaruWidgetLink")

    OnCreate {
      try {
        watchLaunchActivity()
      } catch (_: RuntimeException) {
        // No application context: launchKey and launchUri fall back to the current activity only.
      }
    }

    OnDestroy {
      val app = application
      val cb = callbacks
      if (app != null && cb != null) app.unregisterActivityLifecycleCallbacks(cb)
      application = null
      callbacks = null
      seen = null
    }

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
        val intent = launchActivity()?.intent ?: return@Function null
        val (id, fresh) = LaunchKeys.resolve(intent.getStringExtra(LaunchKeys.EXTRA_LAUNCH_ID)) {
          UUID.randomUUID().toString()
        }
        if (fresh) intent.putExtra(LaunchKeys.EXTRA_LAUNCH_ID, id)
        id
      } catch (_: RuntimeException) {
        null
      }
    }

    // The nokaru:// link of the current activity's latest intent, or null (LaunchUris): the new
    // intent delivered to this same activity if there was one (JS only asks when its root mounts,
    // so that intent arrived before anything could handle it), else its launch intent. Never an
    // earlier activity's intent, and null for a launch without a link.
    Function("launchUri") {
      try {
        val intent = latest() ?: return@Function null
        LaunchUris.launchUri(intent.action, intent.dataString, intent.flags)
      } catch (_: RuntimeException) {
        null
      }
    }

    // The system's dynamic colours for the widgets (#1020), or null below Android 12 (SystemPalette)
    Function("systemPalette") {
      val context = appContext.reactContext?.applicationContext ?: return@Function null
      SystemPalette.read(context)
    }

    OnNewIntent { intent ->
      // launchActivity(): the activity may not be React Native's current one yet (not resumed)
      val activity = launchActivity()
      delivered = if (activity != null) Delivered(WeakReference(activity), intent) else null
    }

    OnActivityDestroys {
      delivered = null
    }
  }
}
