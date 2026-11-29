package app.nokaru.restcountdown

import androidx.core.app.NotificationCompat

/**
 * Everything the countdown notification is built from, as plain values: a pure function
 * of its inputs, so it is unit-tested on the JVM without Robolectric. The module applies
 * it to a NotificationCompat.Builder field for field.
 */
data class RestCountdownSpec(
  val channelId: String,
  val notificationId: Int,
  val title: String,
  val body: String,
  /** The chronometer counts down to this (epoch ms). */
  val whenMs: Long,
  /** The system removes the notification at the rest end, even while JS is frozen. */
  val timeoutAfterMs: Long,
  val ongoing: Boolean,
  val usesChronometer: Boolean,
  val chronometerCountDown: Boolean,
  val showWhen: Boolean,
  val onlyAlertOnce: Boolean,
  val silent: Boolean,
  /**
   * Set per notification (NotificationCompat.VISIBILITY_PRIVATE): the lock screen shows only
   * that a notification exists. A channel's lockscreenVisibility can't do this: Android
   * ignores it on a channel the app creates.
   */
  val visibility: Int,
)

object RestCountdownSpecs {
  const val CHANNEL_ID = "rest-countdown"
  const val CHANNEL_NAME = "Rest countdown"
  const val NOTIFICATION_ID = 0x5245 // "RE"
  /** A compile-time constant (0), inlined, so the JVM test loads no Android class. */
  const val VISIBILITY_PRIVATE = NotificationCompat.VISIBILITY_PRIVATE

  /** Null when the rest is already over: nothing to count down, clear instead. */
  fun build(endAtMs: Long, nowMs: Long, title: String, body: String): RestCountdownSpec? {
    if (endAtMs <= nowMs) return null
    return RestCountdownSpec(
      channelId = CHANNEL_ID,
      notificationId = NOTIFICATION_ID,
      title = title,
      body = body,
      whenMs = endAtMs,
      timeoutAfterMs = endAtMs - nowMs,
      ongoing = true,
      usesChronometer = true,
      chronometerCountDown = true,
      showWhen = true,
      onlyAlertOnce = true,
      silent = true,
      visibility = VISIBILITY_PRIVATE,
    )
  }
}
