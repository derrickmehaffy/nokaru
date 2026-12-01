package app.nokaru.restcountdown

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The rest countdown while the app is in the background: one ongoing, silent, LOW-importance
 * notification whose chronometer the system ticks down to the rest end. JS decides when it
 * shows (only backgrounded during rest) and clears it; setTimeoutAfter removes it at the end
 * even if JS never runs again. Every failure is swallowed: no countdown, never a crash.
 */
class RestCountdownModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NokaruRestCountdown")

    Function("show") { endAtMs: Double, title: String, body: String ->
      appContext.reactContext?.let { show(it, endAtMs.toLong(), title, body) }
      Unit
    }

    Function("clear") {
      appContext.reactContext?.let { clear(it) }
      Unit
    }

    // The ad-hoc workout (count-up): running from `baseMs`, or paused (no time shown)
    Function("showWorkout") { baseMs: Double, title: String, body: String ->
      appContext.reactContext?.let { post(it, WorkoutSpecs.running(baseMs.toLong(), title, body), WorkoutSpecs.CHANNEL_NAME) }
      Unit
    }

    Function("showWorkoutPaused") { title: String, body: String ->
      appContext.reactContext?.let { post(it, WorkoutSpecs.paused(title, body), WorkoutSpecs.CHANNEL_NAME) }
      Unit
    }

    Function("clearWorkout") {
      appContext.reactContext?.let { cancel(it, WorkoutSpecs.NOTIFICATION_ID) }
      Unit
    }
  }

  private fun show(context: Context, endAtMs: Long, title: String, body: String) {
    val spec = RestCountdownSpecs.build(endAtMs, System.currentTimeMillis(), title, body)
    if (spec == null) {
      clear(context)
      return
    }
    post(context, spec, RestCountdownSpecs.CHANNEL_NAME)
  }

  private fun post(context: Context, spec: RestCountdownSpec, channelName: String) {
    val manager = NotificationManagerCompat.from(context)
    // POST_NOTIFICATIONS is asked by the rest-alert flow (notify.ts); never asked here.
    if (!manager.areNotificationsEnabled()) return
    try {
      manager.createNotificationChannel(
        NotificationChannelCompat.Builder(spec.channelId, NotificationManagerCompat.IMPORTANCE_LOW)
          .setName(channelName)
          .setShowBadge(false)
          .setVibrationEnabled(false)
          .setSound(null, null)
          .build(),
      )
      val builder = NotificationCompat.Builder(context, spec.channelId)
        .setSmallIcon(smallIcon(context))
        .setContentTitle(spec.title)
        .setContentText(spec.body)
        .setOngoing(spec.ongoing)
        .setUsesChronometer(spec.usesChronometer)
        .setChronometerCountDown(spec.chronometerCountDown)
        .setWhen(spec.whenMs)
        .setShowWhen(spec.showWhen)
        .setOnlyAlertOnce(spec.onlyAlertOnce)
        .setSilent(spec.silent)
        .setVisibility(spec.visibility)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setContentIntent(openAppIntent(context, spec.notificationId))
      if (spec.timeoutAfterMs > 0) builder.setTimeoutAfter(spec.timeoutAfterMs)
      manager.notify(spec.notificationId, builder.build())
    } catch (_: SecurityException) {
      // Notifications revoked between the check and the post.
    } catch (_: RuntimeException) {
      // Never crash the app over a countdown.
    }
  }

  private fun clear(context: Context) = cancel(context, RestCountdownSpecs.NOTIFICATION_ID)

  private fun cancel(context: Context, id: Int) {
    try {
      NotificationManagerCompat.from(context).cancel(id)
    } catch (_: RuntimeException) {
      // ignore
    }
  }

  /** The same small icon expo-notifications uses by default: the app's own icon. */
  private fun smallIcon(context: Context): Int {
    val res = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (res != 0) res else context.applicationInfo.icon
  }

  /** Tapping it brings the existing task (the gym day) to the front. */
  private fun openAppIntent(context: Context, requestCode: Int): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    return PendingIntent.getActivity(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }
}
