package app.nokaru.flagsecure

import android.view.WindowManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * FLAG_SECURE on the current activity's window, and nothing else (SEC-060, FS): no callbacks,
 * no listeners, no permissions. JS (src/features/security/secureScreen.ts) decides when, with a
 * reference count; a recreated activity gets the flag back on entering the foreground. No activity:
 * nothing happens. Every failure is swallowed, never a crash.
 */
class FlagSecureModule : Module() {
  /** What JS last asked for: re-applied when an activity comes to the foreground (a recreated one). */
  @Volatile private var wanted = false

  private fun apply(on: Boolean) {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      try {
        val flag = WindowManager.LayoutParams.FLAG_SECURE
        if (on) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
      } catch (_: RuntimeException) {
        // The activity is finishing or has no window: nothing to secure.
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("NokaruFlagSecure")

    Function("setSecure") { on: Boolean ->
      wanted = on
      apply(on)
      Unit
    }

    // A font or density change recreates the activity with a fresh window (no flag): put it back
    // while a secret is still on screen (PM ruling on #182).
    OnActivityEntersForeground {
      if (wanted) apply(true)
    }
  }
}
