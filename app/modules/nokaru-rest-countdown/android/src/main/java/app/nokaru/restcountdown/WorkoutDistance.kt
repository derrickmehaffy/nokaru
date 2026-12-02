package app.nokaru.restcountdown

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.roundToLong
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * GPS distance maths (design 2026-12-01-gps-distance §2), pure so it runs on the JVM with no
 * Android class. The TypeScript twin is src/features/activity/gps/distance.ts; both are pinned by
 * the same cases (WorkoutDistanceTest / gpsDistance.test.ts).
 *
 * A [Fix] lives only here, in the service's memory: nothing outside this file and the service ever
 * sees a coordinate. The bridge carries totals and an accuracy state (Security §11.3).
 */
data class Fix(val lat: Double, val lng: Double, val accuracyM: Double, val timeMs: Long)

enum class FixResult { FIRST, ADDED, INACCURATE, STILL, JUMP, STALE }

/** The running total, and the anchor the next segment is measured from (null after a pause). */
class WorkoutDistance(private val ride: Boolean, private val approximate: Boolean, startM: Double = 0.0) {
  var totalM: Double = startM.coerceIn(0.0, MAX_DISTANCE_M)
    private set
  private var anchor: Fix? = null

  fun add(fix: Fix): FixResult {
    val maxAcc = if (approximate) MAX_ACCURACY_APPROX_M else MAX_ACCURACY_PRECISE_M
    if (!(fix.accuracyM >= 0.0) || fix.accuracyM > maxAcc || !fix.lat.isFinite() || !fix.lng.isFinite()) return FixResult.INACCURATE
    val a = anchor ?: run {
      anchor = fix
      return FixResult.FIRST
    }
    val dt = (fix.timeMs - a.timeMs) / 1000.0
    if (!(dt > 0.0)) return FixResult.STALE
    val d = haversineM(a.lat, a.lng, fix.lat, fix.lng)
    if (d < a.accuracyM + fix.accuracyM) return FixResult.STILL
    if (d / dt > (if (ride) MAX_SPEED_RIDE else MAX_SPEED_FOOT)) return FixResult.JUMP
    totalM = min(MAX_DISTANCE_M, totalM + d)
    anchor = fix
    return FixResult.ADDED
  }

  /** A pause or a restart: the next fix starts a fresh segment, so the gap is never counted. */
  fun breakSegment() {
    anchor = null
  }

  /** Forget every point (stop, discard, wipe). */
  fun clear() {
    anchor = null
    totalM = 0.0
  }

  companion object {
    const val MAX_ACCURACY_PRECISE_M = 20.0
    const val MAX_ACCURACY_APPROX_M = 200.0
    const val MAX_SPEED_FOOT = 12.0
    const val MAX_SPEED_RIDE = 25.0
    const val MAX_DISTANCE_M = 1_000_000.0
    private const val R = 6_371_008.8

    fun haversineM(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
      val dLat = Math.toRadians(lat2 - lat1)
      val dLng = Math.toRadians(lng2 - lng1)
      val h = sin(dLat / 2) * sin(dLat / 2) + cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLng / 2) * sin(dLng / 2)
      return 2 * R * asin(min(1.0, sqrt(h)))
    }

    /** Metres to 0.1, as `distanceM` is stored. */
    fun rounded(m: Double): Double = (m.coerceIn(0.0, MAX_DISTANCE_M) * 10).roundToLong() / 10.0
  }
}

/** Live pace from the last ~60 s of totals (time and metres only, never a position). */
class RecentPace {
  private val samples = ArrayDeque<Pair<Long, Double>>()

  fun push(timeMs: Long, totalM: Double) {
    samples.addLast(timeMs to totalM)
    while (samples.size > 2 && timeMs - samples[1].first >= WINDOW_MS) samples.removeFirst()
  }

  fun reset() = samples.clear()

  /** m/s, or null with under 10 s or 10 m to go on. */
  fun speed(): Double? {
    if (samples.size < 2) return null
    val (t0, m0) = samples.first()
    val (t1, m1) = samples.last()
    val dt = (t1 - t0) / 1000.0
    val dm = m1 - m0
    if (dt < 10 || dm < 10) return null
    return dm / dt
  }

  companion object {
    const val WINDOW_MS = 60_000L
  }
}

/** The notification line: "1.84 mi · 9:12 /mi" (pace on foot, speed on a ride). Pure, no position. */
object WorkoutText {
  private const val M_PER_MI = 1609.344

  fun distance(m: Double, metric: Boolean): String =
    if (metric) String.format(java.util.Locale.US, "%.2f km", m / 1000) else String.format(java.util.Locale.US, "%.2f mi", m / M_PER_MI)

  fun pace(mps: Double?, ride: Boolean, metric: Boolean): String? {
    if (mps == null || !(mps > 0)) return null
    val unitM = if (metric) 1000.0 else M_PER_MI
    if (ride) return String.format(java.util.Locale.US, "%.1f %s", mps * 3600 / unitM, if (metric) "km/h" else "mph")
    val secPer = unitM / mps
    if (secPer >= 3600) return null
    val total = secPer.roundToLong()
    return String.format(java.util.Locale.US, "%d:%02d %s", total / 60, total % 60, if (metric) "/km" else "/mi")
  }

  fun line(m: Double, mps: Double?, ride: Boolean, metric: Boolean): String {
    val p = pace(mps, ride, metric)
    return if (p == null) distance(m, metric) else "${distance(m, metric)} · $p"
  }
}
