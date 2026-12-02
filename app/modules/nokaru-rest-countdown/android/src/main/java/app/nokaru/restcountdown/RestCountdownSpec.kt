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
  /** The system removes the notification at the rest end, even while JS is frozen. 0: never (a workout). */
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

/**
 * The ad-hoc workout's ongoing notification (1.4.0, design 2026-12-01-adhoc-workouts): its own
 * channel and id, so it never replaces a rest countdown. Running, the chronometer counts UP from
 * `baseMs` (the start, moved later by the paused time), so the system shows the moving time with
 * no JS running. Paused, a chronometer can't stop, so it shows the title and body with no time.
 * Never timed out: the workout ends only when the user finishes it (JS clears it then).
 */
object WorkoutSpecs {
  const val CHANNEL_ID = "workout"
  const val CHANNEL_NAME = "Workout"
  const val NOTIFICATION_ID = 0x574B // "WK"

  fun running(baseMs: Long, title: String, body: String) = RestCountdownSpec(
    channelId = CHANNEL_ID,
    notificationId = NOTIFICATION_ID,
    title = title,
    body = body,
    whenMs = baseMs,
    timeoutAfterMs = 0,
    ongoing = true,
    usesChronometer = true,
    chronometerCountDown = false,
    showWhen = true,
    onlyAlertOnce = true,
    silent = true,
    visibility = RestCountdownSpecs.VISIBILITY_PRIVATE,
  )

  /**
   * Running with GPS (1.6): the same count-up chronometer, with the distance and pace line as the body
   * ("1.84 mi · 9:12 /mi"). Type, distance and pace only: never a position or a place (§3), and
   * VISIBILITY_PRIVATE, so the lock screen shows none of it (Security §11.2).
   */
  fun tracking(baseMs: Long, title: String, line: String) = running(baseMs, title, line)

  fun paused(title: String, body: String) = RestCountdownSpec(
    channelId = CHANNEL_ID,
    notificationId = NOTIFICATION_ID,
    title = title,
    body = body,
    whenMs = 0,
    timeoutAfterMs = 0,
    ongoing = true,
    usesChronometer = false,
    chronometerCountDown = false,
    showWhen = false,
    onlyAlertOnce = true,
    silent = true,
    visibility = RestCountdownSpecs.VISIBILITY_PRIVATE,
  )
}
