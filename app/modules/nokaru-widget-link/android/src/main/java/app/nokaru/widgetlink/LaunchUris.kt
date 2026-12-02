package app.nokaru.widgetlink

/**
 * The nokaru:// link the current launch intent opened the app with, for JS to use when
 * expo-router's own read of it timed out (the first widget tap after an app update).
 *
 * Why: after an update, WidgetRedrawOnUpdate runs the widget task, which starts the JS runtime
 * with no activity. The first tap then starts MainActivity in that warm process, and expo-router
 * asks React Native for the initial URL with a 150 ms timeout
 * (expo-router/build/fork/getInitialURLWithTimeout.js). React Native waits for the activity to
 * resume; on a slow first start after an update that takes longer, the timeout wins, the app opens
 * at the root and the widget's action (focus the meal box) is lost. JS asks this for the link
 * instead (app/src/features/widget/launchOnce.ts).
 *
 * Only a VIEW intent carrying a nokaru:// link counts, and never one re-opened from recents: a
 * launch with no link (the launcher icon) is null, never an earlier launch's link. Pure, so it's
 * unit-tested (src/test/.../WidgetClickPolicyTest.kt).
 */
object LaunchUris {
  /** The app's own scheme (app.config.ts `scheme`). */
  const val SCHEME = "nokaru"

  /** Intent.ACTION_VIEW. */
  const val ACTION_VIEW = "android.intent.action.VIEW"

  /** Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY: the activity was re-opened from recents. */
  const val FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY = 0x00100000

  /** The link to report for an intent's [action], [data] string and [flags], or null. */
  fun launchUri(action: String?, data: String?, flags: Int): String? {
    if (action != ACTION_VIEW) return null
    if (data.isNullOrEmpty() || !data.startsWith("$SCHEME:")) return null
    if ((flags and FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return null
    return data
  }

  /**
   * Whether an activity of class [className] is the one whose launch intent counts: the app's
   * launcher activity (MainActivity), never another activity of the app. [launcherClassName] null
   * (no launcher found) counts none.
   */
  fun isLaunchActivity(className: String?, launcherClassName: String?): Boolean =
    launcherClassName != null && className == launcherClassName
}
