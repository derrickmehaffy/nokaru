package app.nokaru.flagsecure

import android.view.WindowManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * FLAG_SECURE on the current activity's window, and nothing else (SEC-060, FS): no callbacks,
 * no listeners, no permissions. JS (src/features/security/secureScreen.ts) decides when, with a
 * reference count. No activity: nothing happens. Every failure is swallowed, never a crash.
 */
class FlagSecureModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NokaruFlagSecure")

    Function("setSecure") { on: Boolean ->
      val activity = appContext.currentActivity ?: return@Function Unit
      activity.runOnUiThread {
        try {
          val flag = WindowManager.LayoutParams.FLAG_SECURE
          if (on) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
        } catch (_: RuntimeException) {
          // The activity is finishing or has no window: nothing to secure.
        }
      }
      Unit
    }
  }
}
