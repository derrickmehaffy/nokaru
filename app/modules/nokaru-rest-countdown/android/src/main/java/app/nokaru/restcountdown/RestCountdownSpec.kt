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
  /**
   * The session card (Research 38, item 2): posted under the tag of the scheduled "Rest done"
   * (expo-notifications posts with tag = its identifier and id 0), so "Rest done" replaces the card
   * in place at the rest's end. Null: our own id, no tag.
   */
  val tag: String? = null,
  /** What a secure lock screen shows instead (the card's publicVersion): no lift name. Null: none. */
  val publicTitle: String? = null,
  /** Android 16+: a Live Update (requestPromotedOngoing), the status-bar chip and always-on display. */
  val promoted: Boolean = false,
  /**
   * Its channel is created at DEFAULT importance (still no sound, no vibration): Android hides LOW
   * ("silent") notifications from a secure lock screen by default, where the session card is for.
   */
  val channelDefault: Boolean = false,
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
 * The gym session card (Research 38, item 2; PM 2026-12-19): the rest countdown grown into the
 * session's one notification. Resting (or a warm-up or finisher running), a countdown to its end,
 * timed out there; between sets, "Up next" with no time. Always PRIVATE, with a public version
 * that names no lift. No action of its own: at the rest's end "Rest done" (with its Log as planned)
 * replaces it under the same tag and id, so the locked action stays exactly today's.
 */
object SessionCardSpecs {
  /** expo-notifications' id for every notification it posts (ExpoPresentationDelegate). */
  const val EXPO_NOTIFY_ID = 0
  /**
   * The card's own channel (QA 2 on #943, #954): DEFAULT importance so a secure lock screen lists it,
   * silent by its settings. A new id: a channel's importance can't be raised once created.
   */
  const val CHANNEL_ID = "gym-session"
  const val CHANNEL_NAME = "Gym session"
  /**
   * A rest card stays this long past the rest's end (QA 2 on #943): without exact alarms "Rest done"
   * (which replaces it in place) can come a minute late, and the countdown then shows the overrun.
   */
  const val REST_GRACE_MS = 120_000L

  /** Null when the time is already up: clear instead. */
  fun counting(endAtMs: Long, nowMs: Long, title: String, body: String, publicTitle: String, tag: String?): RestCountdownSpec? {
    val base = RestCountdownSpecs.build(endAtMs, nowMs, title, body) ?: return null
    return base.copy(
      channelId = CHANNEL_ID,
      notificationId = if (tag != null) EXPO_NOTIFY_ID else RestCountdownSpecs.NOTIFICATION_ID,
      // Under "Rest done"'s tag it waits for it (the grace); cardio (no tag) ends with its time
      timeoutAfterMs = if (tag != null) base.timeoutAfterMs + REST_GRACE_MS else base.timeoutAfterMs,
      channelDefault = true,
      tag = tag,
      publicTitle = publicTitle,
      promoted = true,
    )
  }

  /** Between sets: what's next, no time, no timeout (cleared by the app). */
  fun upNext(title: String, body: String, publicTitle: String) = RestCountdownSpec(
    channelId = CHANNEL_ID,
    notificationId = RestCountdownSpecs.NOTIFICATION_ID,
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
    publicTitle = publicTitle,
    channelDefault = true,
  )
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
