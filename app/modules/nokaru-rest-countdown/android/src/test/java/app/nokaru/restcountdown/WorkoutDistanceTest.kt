package app.nokaru.restcountdown

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The same cases as src/features/activity/__tests__/gpsDistance.test.ts (the TypeScript twin). */
class WorkoutDistanceTest {
  private val t0 = 1_800_000_000_000L
  private fun fix(northM: Double, sec: Int, acc: Double = 5.0) = Fix(45 + northM / 111_195, -122.0, acc, t0 + sec * 1000L)
  private fun run(d: WorkoutDistance, vararg fixes: Fix) = fixes.map { d.add(it) }

  @Test
  fun haversineOneDegreeOfLatitude() {
    assertEquals(111_195.0, WorkoutDistance.haversineM(0.0, 0.0, 1.0, 0.0), 10.0)
  }

  @Test
  fun aWalkAddsItsSegmentsAndTheFirstFixOnlyAnchors() {
    val d = WorkoutDistance(ride = false, approximate = false)
    assertEquals(listOf(FixResult.FIRST, FixResult.ADDED, FixResult.ADDED), run(d, fix(0.0, 0), fix(30.0, 10), fix(60.0, 20)))
    assertEquals(60.0, WorkoutDistance.rounded(d.totalM), 0.5)
  }

  @Test
  fun inaccurateFixesAreIgnored() {
    assertEquals(FixResult.INACCURATE, WorkoutDistance(false, false).add(fix(0.0, 0, 25.0)))
    assertEquals(FixResult.FIRST, WorkoutDistance(false, approximate = true).add(fix(0.0, 0, 25.0)))
    assertEquals(FixResult.INACCURATE, WorkoutDistance(false, approximate = true).add(fix(0.0, 0, 250.0)))
  }

  @Test
  fun standingStillAddsNothingAndKeepsTheAnchor() {
    val d = WorkoutDistance(false, false)
    assertEquals(
      listOf(FixResult.FIRST, FixResult.STILL, FixResult.STILL, FixResult.ADDED),
      run(d, fix(0.0, 0, 10.0), fix(8.0, 10, 10.0), fix(15.0, 20, 10.0), fix(25.0, 30, 10.0)),
    )
    assertEquals(25.0, WorkoutDistance.rounded(d.totalM), 0.5)
  }

  @Test
  fun jumpsFasterThanTheTypeAllowsAreNeverDistance() {
    assertEquals(FixResult.JUMP, run(WorkoutDistance(ride = false, approximate = false), fix(0.0, 0), fix(150.0, 10))[1])
    assertEquals(FixResult.ADDED, run(WorkoutDistance(ride = true, approximate = false), fix(0.0, 0), fix(150.0, 10))[1])
    assertEquals(FixResult.JUMP, run(WorkoutDistance(ride = true, approximate = false), fix(0.0, 0), fix(300.0, 10))[1])
  }

  @Test
  fun aPauseBreaksTheSegment() {
    val d = WorkoutDistance(false, false)
    run(d, fix(0.0, 0), fix(30.0, 10))
    d.breakSegment()
    run(d, fix(500.0, 400), fix(530.0, 410))
    assertEquals(60.0, WorkoutDistance.rounded(d.totalM), 0.5)
  }

  @Test
  fun staleFixesAreSkippedAndTheTotalIsCapped() {
    assertEquals(FixResult.STALE, run(WorkoutDistance(false, false), fix(0.0, 10), fix(30.0, 10))[1])
    val d = WorkoutDistance(false, false, startM = 999_990.0)
    run(d, fix(0.0, 0), fix(30.0, 10))
    assertEquals(1_000_000.0, d.totalM, 0.0)
  }

  @Test
  fun clearForgetsTheTotalAndTheAnchor() {
    val d = WorkoutDistance(false, false)
    run(d, fix(0.0, 0), fix(30.0, 10))
    d.clear()
    assertEquals(0.0, d.totalM, 0.0)
    assertEquals(FixResult.FIRST, d.add(fix(60.0, 20)))
  }

  @Test
  fun recentPaceFromTheLastMinute() {
    val p = RecentPace()
    p.push(0, 0.0)
    assertNull(p.speed())
    for (s in 10..120 step 10) p.push(s * 1000L, s * 3.0)
    assertEquals(3.0, p.speed()!!, 1e-9)
    val short = RecentPace().apply { push(0, 0.0); push(5000, 20.0) }
    assertNull(short.speed())
  }

  @Test
  fun notificationLineHasDistanceAndPaceOnlyNoPosition() {
    assertEquals("1.84 mi · 9:12 /mi", WorkoutText.line(2961.0, 2.915, ride = false, metric = false))
    assertEquals("2.96 km · 5:43 /km", WorkoutText.line(2961.0, 2.915, ride = false, metric = true))
    assertEquals("1.84 mi · 14.2 mph", WorkoutText.line(2961.0, 6.35, ride = true, metric = false))
    assertEquals("2.96 km", WorkoutText.line(2961.0, null, ride = false, metric = true))
    assertNull(WorkoutText.pace(0.2, ride = false, metric = false))
  }
}
