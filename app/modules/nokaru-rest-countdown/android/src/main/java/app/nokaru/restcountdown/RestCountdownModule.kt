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
  }

  private fun show(context: Context, endAtMs: Long, title: String, body: String) {
    val spec = RestCountdownSpecs.build(endAtMs, System.currentTimeMillis(), title, body)
    if (spec == null) {
      clear(context)
      return
    }
    val manager = NotificationManagerCompat.from(context)
    // POST_NOTIFICATIONS is asked by the rest-alert flow (notify.ts); never asked here.
    if (!manager.areNotificationsEnabled()) return
    try {
      manager.createNotificationChannel(
        NotificationChannelCompat.Builder(spec.channelId, NotificationManagerCompat.IMPORTANCE_LOW)
          .setName(RestCountdownSpecs.CHANNEL_NAME)
          .setShowBadge(false)
          .setVibrationEnabled(false)
          .setSound(null, null)
          .build(),
      )
      val notification = NotificationCompat.Builder(context, spec.channelId)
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
        .setTimeoutAfter(spec.timeoutAfterMs)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setContentIntent(openAppIntent(context))
        .build()
      manager.notify(spec.notificationId, notification)
    } catch (_: SecurityException) {
      // Notifications revoked between the check and the post.
    } catch (_: RuntimeException) {
      // Never crash the app over a countdown.
    }
  }

  private fun clear(context: Context) {
    try {
      NotificationManagerCompat.from(context).cancel(RestCountdownSpecs.NOTIFICATION_ID)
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
  private fun openAppIntent(context: Context): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    return PendingIntent.getActivity(
      context,
      RestCountdownSpecs.NOTIFICATION_ID,
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }
}
