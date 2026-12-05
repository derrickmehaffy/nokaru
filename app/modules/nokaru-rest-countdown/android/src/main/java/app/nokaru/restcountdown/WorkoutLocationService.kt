package app.nokaru.restcountdown

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.os.Build
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.File

/**
 * GPS distance for an ad-hoc workout (design 2026-12-01-gps-distance §1, Option B): a foreground
 * service of type `location` that owns the workout notification while GPS is on, so tracking goes on
 * with the screen off.
 *
 * - **Started only from the open app** ([WorkoutLocation.start] checks the app is in the foreground
 *   and a location permission is held). Never exported, no intent filter (Security §11.1).
 * - **The platform LocationManager only:** FUSED_PROVIDER on API 31+, else GPS_PROVIDER. No Play
 *   services, no map SDK (§10).
 * - **Positions stay in this process's memory** ([WorkoutDistance]): the bridge gets totals and an
 *   accuracy state; the only file is the running total in metres (no coordinate, no time), deleted at
 *   stop. Nothing here logs a location.
 */
class WorkoutLocationService : Service() {
  private var manager: LocationManager? = null
  private var listener: LocationListener? = null
  private var lastNotifyMs = 0L

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val cfg = WorkoutLocation.config
    // Restarted by the system with no config (it never is: START_NOT_STICKY), or the permission is gone
    if (cfg == null || !WorkoutLocation.hasPermission(this)) {
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      ServiceCompat.startForeground(
        this,
        WorkoutSpecs.NOTIFICATION_ID,
        WorkoutLocation.notification(this, cfg, WorkoutLocation.snapshot()),
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0,
      )
    } catch (_: RuntimeException) {
      // Not allowed now (the app left the foreground, or the permission was revoked): no GPS, no crash
      WorkoutLocation.onServiceGone()
      stopSelf()
      return START_NOT_STICKY
    }
    requestUpdates()
    return START_NOT_STICKY
  }

  @SuppressLint("MissingPermission") // checked in onStartCommand, and SecurityException is caught
  private fun requestUpdates() {
    if (listener != null) return
    val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
    val provider = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && lm.hasProvider(LocationManager.FUSED_PROVIDER)) {
      LocationManager.FUSED_PROVIDER
    } else {
      LocationManager.GPS_PROVIDER
    }
    val l = LocationListener { loc -> onLocation(loc) }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        // High accuracy, or FUSED stays on Wi-Fi and cell (BALANCED is the legacy call's default) and
        // never turns GPS on: a run's distance needs GPS fixes (seen on the emulator)
        val request = LocationRequest.Builder(INTERVAL_MS)
          .setQuality(LocationRequest.QUALITY_HIGH_ACCURACY)
          .setMinUpdateDistanceMeters(MIN_DISTANCE_M)
          .build()
        lm.requestLocationUpdates(provider, request, ContextCompat.getMainExecutor(this), l)
      } else {
        // GPS_PROVIDER is GPS already
        lm.requestLocationUpdates(provider, INTERVAL_MS, MIN_DISTANCE_M, l, Looper.getMainLooper())
      }
      manager = lm
      listener = l
    } catch (_: SecurityException) {
      stopSelf()
    } catch (_: IllegalArgumentException) {
      // No such provider on this phone
      stopSelf()
    }
  }

  private fun onLocation(loc: Location) {
    val acc = if (loc.hasAccuracy()) loc.accuracy.toDouble() else Double.MAX_VALUE
    // Elapsed realtime, not wall time: a clock change can't make a segment look fast or stale
    val timeMs = loc.elapsedRealtimeNanos / 1_000_000
    val added = WorkoutLocation.onFix(this, Fix(loc.latitude, loc.longitude, acc, timeMs), SystemClock.elapsedRealtime())
    val now = SystemClock.elapsedRealtime()
    if (added && now - lastNotifyMs >= NOTIFY_EVERY_MS) {
      lastNotifyMs = now
      WorkoutLocation.config?.let { cfg ->
        try {
          NotificationManagerCompat.from(this).notify(WorkoutSpecs.NOTIFICATION_ID, WorkoutLocation.notification(this, cfg, WorkoutLocation.snapshot()))
        } catch (_: SecurityException) {
          // notifications revoked: the service goes on
        }
      }
    }
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // The app was swiped away: GPS stops with it; the next launch offers Resume (§1)
    stopSelf()
  }

  override fun onDestroy() {
    listener?.let { l -> manager?.removeUpdates(l) }
    listener = null
    manager = null
    WorkoutLocation.onServiceGone()
    super.onDestroy()
  }

  companion object {
    const val INTERVAL_MS = 3_000L
    const val MIN_DISTANCE_M = 2f
    const val NOTIFY_EVERY_MS = 10_000L
  }
}

/** What a workout tracks: set by JS at start. Totals and labels only. */
data class WorkoutLocationConfig(
  val ride: Boolean,
  val metric: Boolean,
  val approximate: Boolean,
  /** The chronometer's base (start + paused time), as the plain workout notification uses. */
  val baseMs: Long,
  val title: String,
)

/** The state the bridge exposes: a total and an accuracy state, never a position (Security §11.3). */
data class WorkoutLocationSnapshot(
  val running: Boolean,
  val distanceM: Double,
  /** "finding" until the first good fix, then "good", or "weak" while fixes stay inaccurate. */
  val accuracy: String,
  val approximate: Boolean,
  val speedMps: Double?,
)

/**
 * The service's shared state, in this process only: the module (JS bridge) and the service meet
 * here. Every method fails soft.
 */
object WorkoutLocation {
  private const val TOTAL_FILE = "workout-distance-total"
  /** Weak once no fix has been good for this long. */
  private const val WEAK_AFTER_MS = 15_000L

  @Volatile var config: WorkoutLocationConfig? = null
    private set
  private var distance: WorkoutDistance? = null
  private val pace = RecentPace()
  private var hadGoodFix = false
  private var lastGoodAtMs = 0L
  private var lastFixAtMs = 0L
  private var running = false
  /** The module's event sink while the app is open (null in the background). */
  @Volatile var onUpdate: ((WorkoutLocationSnapshot) -> Unit)? = null

  fun hasPermission(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
      ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

  fun hasPrecise(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

  /** The app is visible now (Security §10: the FGS starts only from a visible workout). */
  fun inForeground(): Boolean {
    val info = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(info)
    return info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  }

  /**
   * Start (or resume) tracking. `fresh`: a new workout, the total starts at 0; otherwise the saved
   * total carries on and the next fix starts a fresh segment. False when refused (not in the
   * foreground, no permission) or the system wouldn't start it.
   */
  @Synchronized
  fun start(context: Context, fresh: Boolean, ride: Boolean, metric: Boolean, baseMs: Long, title: String): Boolean {
    if (!StartGuard.allowed(inForeground(), hasPermission(context))) return false
    val approximate = !hasPrecise(context)
    val startM = if (fresh) {
      deleteTotal(context)
      0.0
    } else {
      readTotal(context)
    }
    config = WorkoutLocationConfig(ride, metric, approximate, baseMs, title)
    distance = WorkoutDistance(ride, approximate, startM)
    pace.reset()
    pace.push(SystemClock.elapsedRealtime(), startM)
    hadGoodFix = false
    lastGoodAtMs = 0L
    lastFixAtMs = 0L
    running = true
    return try {
      ContextCompat.startForegroundService(context, Intent(context, WorkoutLocationService::class.java))
      emit()
      true
    } catch (_: RuntimeException) {
      running = false
      false
    }
  }

  /**
   * Stop tracking. `keepTotal`: a pause (the total stays in its file for Resume); otherwise a finish,
   * discard or wipe: the points and the file go.
   */
  @Synchronized
  fun stop(context: Context, keepTotal: Boolean) {
    running = false
    if (keepTotal) {
      distance?.let { writeTotal(context, it.totalM) }
      distance?.breakSegment()
    } else {
      distance?.clear()
      distance = null
      deleteTotal(context)
    }
    pace.reset()
    try {
      context.stopService(Intent(context, WorkoutLocationService::class.java))
    } catch (_: RuntimeException) {
      // not running
    }
    if (!keepTotal) config = null
    emit()
  }

  /** GPS is on now: the service owns the workout notification, so the plain one stays out of its way. */
  val isRunning: Boolean
    get() = running

  @Synchronized
  fun onServiceGone() {
    running = false
    distance?.breakSegment()
  }

  /** One fix from the service. True when it added distance. */
  @Synchronized
  fun onFix(context: Context, fix: Fix, nowMs: Long): Boolean {
    val d = distance ?: return false
    lastFixAtMs = nowMs
    val r = d.add(fix)
    if (r == FixResult.FIRST || r == FixResult.ADDED || r == FixResult.STILL) {
      hadGoodFix = true
      lastGoodAtMs = nowMs
    }
    val added = r == FixResult.ADDED
    if (added) {
      pace.push(nowMs, d.totalM)
      writeTotal(context, d.totalM)
    }
    emit()
    return added
  }

  @Synchronized
  fun snapshot(): WorkoutLocationSnapshot {
    val d = distance
    val now = SystemClock.elapsedRealtime()
    val accuracy = when {
      !hadGoodFix -> "finding"
      now - lastGoodAtMs > WEAK_AFTER_MS -> "weak"
      else -> "good"
    }
    return WorkoutLocationSnapshot(
      running = running,
      distanceM = WorkoutDistance.rounded(d?.totalM ?: 0.0),
      accuracy = accuracy,
      approximate = config?.approximate ?: false,
      speedMps = pace.speed(),
    )
  }

  private fun emit() {
    val sink = onUpdate ?: return
    try {
      sink(snapshot())
    } catch (_: RuntimeException) {
      // the bridge is gone
    }
  }

  /** The workout notification while GPS runs: type, distance and pace only (§3), VISIBILITY_PRIVATE. */
  fun notification(context: Context, cfg: WorkoutLocationConfig, s: WorkoutLocationSnapshot): android.app.Notification {
    val spec = WorkoutSpecs.tracking(cfg.baseMs, cfg.title, WorkoutText.line(s.distanceM, s.speedMps, cfg.ride, cfg.metric))
    NotificationChannels.ensure(context, spec.channelId, WorkoutSpecs.CHANNEL_NAME)
    return NotificationChannels.builder(context, spec).build()
  }

  private fun totalFile(context: Context) = File(context.noBackupFilesDir, TOTAL_FILE)

  private fun readTotal(context: Context): Double = try {
    totalFile(context).takeIf { it.exists() }?.readText()?.trim()?.toDoubleOrNull()?.coerceIn(0.0, WorkoutDistance.MAX_DISTANCE_M) ?: 0.0
  } catch (_: Exception) {
    0.0
  }

  /** The file holds one number: the total metres (no coordinate, no time). */
  private fun writeTotal(context: Context, m: Double) {
    try {
      totalFile(context).writeText(WorkoutDistance.rounded(m).toString())
    } catch (_: Exception) {
      // kept in memory for this run
    }
  }

  fun deleteTotal(context: Context) {
    try {
      totalFile(context).delete()
    } catch (_: Exception) {
      // nothing stored
    }
  }
}

/** The start guard, pure for the JVM test (Security §10). */
object StartGuard {
  fun allowed(inForeground: Boolean, hasPermission: Boolean): Boolean = inForeground && hasPermission
}
