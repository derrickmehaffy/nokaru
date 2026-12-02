package app.nokaru.restcountdown

import android.content.Context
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

    // GPS distance (1.6): totals and an accuracy state only, never a position (Security §11.3)
    Events("onWorkoutLocation")

    OnCreate {
      WorkoutLocation.onUpdate = { s -> sendEvent("onWorkoutLocation", snapshotMap(s)) }
    }

    OnDestroy {
      WorkoutLocation.onUpdate = null
    }

    /**
     * Start (or resume) GPS for the workout. Refused (false) unless the app is in the foreground and a
     * location permission is held (Security §10). `fresh`: a new workout, the total starts at 0.
     */
    Function("startWorkoutLocation") { fresh: Boolean, ride: Boolean, metric: Boolean, baseMs: Double, title: String ->
      val ctx = appContext.reactContext ?: return@Function false
      WorkoutLocation.start(ctx, fresh, ride, metric, baseMs.toLong(), title)
    }

    /** Stop GPS. `keepTotal`: a pause; otherwise finish, discard or wipe (the total file goes too). */
    Function("stopWorkoutLocation") { keepTotal: Boolean ->
      appContext.reactContext?.let { WorkoutLocation.stop(it, keepTotal) }
      Unit
    }

    Function("workoutDistance") {
      snapshotMap(WorkoutLocation.snapshot())
    }

    /** Whether a location permission is held, and whether it is precise (the screen's "Rough distance"). */
    Function("locationPermission") {
      val ctx = appContext.reactContext
      when {
        ctx == null || !WorkoutLocation.hasPermission(ctx) -> "none"
        WorkoutLocation.hasPrecise(ctx) -> "precise"
        else -> "approximate"
      }
    }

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
      if (!WorkoutLocation.isRunning) appContext.reactContext?.let { post(it, WorkoutSpecs.running(baseMs.toLong(), title, body), WorkoutSpecs.CHANNEL_NAME) }
      Unit
    }

    Function("showWorkoutPaused") { title: String, body: String ->
      if (!WorkoutLocation.isRunning) appContext.reactContext?.let { post(it, WorkoutSpecs.paused(title, body), WorkoutSpecs.CHANNEL_NAME) }
      Unit
    }

    Function("clearWorkout") {
      if (!WorkoutLocation.isRunning) appContext.reactContext?.let { cancel(it, WorkoutSpecs.NOTIFICATION_ID) }
      Unit
    }
  }

  private fun snapshotMap(s: WorkoutLocationSnapshot): Map<String, Any?> = mapOf(
    "running" to s.running,
    "distanceM" to s.distanceM,
    "accuracy" to s.accuracy,
    "approximate" to s.approximate,
    "speedMps" to s.speedMps,
  )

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
      NotificationChannels.ensure(context, spec.channelId, channelName)
      manager.notify(spec.notificationId, NotificationChannels.builder(context, spec).build())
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
}
