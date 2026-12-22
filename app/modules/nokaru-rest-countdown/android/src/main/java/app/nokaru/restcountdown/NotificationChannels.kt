package app.nokaru.restcountdown

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/** Builds a notification from a [RestCountdownSpec], field for field: shared by the module and the location service. */
object NotificationChannels {
  fun ensure(context: Context, channelId: String, channelName: String, importance: Int = NotificationManagerCompat.IMPORTANCE_LOW) {
    NotificationManagerCompat.from(context).createNotificationChannel(
      NotificationChannelCompat.Builder(channelId, importance)
        .setName(channelName)
        .setShowBadge(false)
        .setVibrationEnabled(false)
        .setSound(null, null)
        .build(),
    )
  }

  fun builder(context: Context, spec: RestCountdownSpec): NotificationCompat.Builder {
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
      .setPriority(if (spec.channelDefault) NotificationCompat.PRIORITY_DEFAULT else NotificationCompat.PRIORITY_LOW)
      .setContentIntent(openAppIntent(context, spec.notificationId))
    if (spec.timeoutAfterMs > 0) builder.setTimeoutAfter(spec.timeoutAfterMs)
    spec.publicTitle?.let { builder.setPublicVersion(publicVersion(context, spec, it)) }
    // Android 16 (API 36) Live Update; the extra is ignored below it
    if (spec.promoted && Build.VERSION.SDK_INT >= 36) builder.addExtras(Bundle().apply { putBoolean(EXTRA_REQUEST_PROMOTED_ONGOING, true) })
    return builder
  }

  /** Notification.EXTRA_REQUEST_PROMOTED_ONGOING (API 36), by value: androidx.core 1.13 predates it. */
  const val EXTRA_REQUEST_PROMOTED_ONGOING = "android.requestPromotedOngoing"

  /** The secure lock screen's version: the public title and the same countdown, nothing else (no lift, no body). */
  private fun publicVersion(context: Context, spec: RestCountdownSpec, title: String) =
    NotificationCompat.Builder(context, spec.channelId)
      .setSmallIcon(smallIcon(context))
      .setContentTitle(title)
      .setUsesChronometer(spec.usesChronometer)
      .setChronometerCountDown(spec.chronometerCountDown)
      .setWhen(spec.whenMs)
      .setShowWhen(spec.showWhen)
      .build()

  /** The same small icon expo-notifications uses by default: the app's own icon. */
  private fun smallIcon(context: Context): Int {
    val res = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (res != 0) res else context.applicationInfo.icon
  }

  /** Tapping it brings the existing task to the front. */
  private fun openAppIntent(context: Context, requestCode: Int): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }
}
