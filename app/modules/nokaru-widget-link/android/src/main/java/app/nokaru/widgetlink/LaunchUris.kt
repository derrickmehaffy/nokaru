package app.nokaru.widgetlink

/**
 * The nokaru:// link of the intent that opened MainActivity, for JS to use when expo-router got
 * none and fell back to the root (the first widget tap after an app update).
 *
 * Why (seen on the emulator): after an update, WidgetRedrawOnUpdate runs the widget task, which
 * starts the JS runtime with no activity, and the system re-opens the app's task from recents
 * (systemui's PackageUpdateActivity) with a plain launcher intent. The first widget tap then
 * reaches that MainActivity as a new intent before JS has mounted: React Native's "url" event has
 * no listener yet, and its initial URL is the launcher intent's (none), so the app opened at the
 * root and the widget's action (focus the meal box) was lost. expo-router's 150 ms timeout on the
 * initial URL (expo-router/build/fork/getInitialURLWithTimeout.js) ends the same way. JS asks the
 * module for the link instead (app/src/features/widget/launchOnce.ts).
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
