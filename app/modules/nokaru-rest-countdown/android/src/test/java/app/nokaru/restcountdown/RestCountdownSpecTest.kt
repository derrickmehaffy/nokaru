package app.nokaru.restcountdown

import androidx.core.app.NotificationCompat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RestCountdownSpecTest {
  private val now = 1_800_000_000_000L

  @Test
  fun buildsAnOngoingSilentCountdownToTheRestEnd() {
    val spec = RestCountdownSpecs.build(now + 90_000, now, "Rest", "Next: Leg press")
    assertNotNull(spec)
    spec!!
    assertEquals("rest-countdown", spec.channelId)
    assertEquals("Rest", spec.title)
    assertEquals("Next: Leg press", spec.body)
    assertEquals(now + 90_000, spec.whenMs)
    assertEquals(90_000L, spec.timeoutAfterMs)
    assertTrue(spec.ongoing)
    assertTrue(spec.usesChronometer)
    assertTrue(spec.chronometerCountDown)
    assertTrue(spec.showWhen)
    assertTrue(spec.onlyAlertOnce)
    assertTrue(spec.silent)
    assertEquals(0, spec.visibility) // Notification.VISIBILITY_PRIVATE
  }

  @Test
  fun theCountdownIsPrivateOnTheLockScreenPerNotification() {
    // Per notification, not per channel (Android ignores an app-created channel's setting).
    val spec = RestCountdownSpecs.build(now + 90_000, now, "Rest", "Next: Leg press")!!
    assertEquals(NotificationCompat.VISIBILITY_PRIVATE, spec.visibility)
    assertTrue(spec.visibility != NotificationCompat.VISIBILITY_PUBLIC)
    assertTrue(spec.visibility != NotificationCompat.VISIBILITY_SECRET)
  }

  @Test
  fun aRestThatIsOverBuildsNothing() {
    assertNull(RestCountdownSpecs.build(now, now, "Rest", ""))
    assertNull(RestCountdownSpecs.build(now - 1, now, "Rest", ""))
  }

  @Test
  fun theBodyCarriesNoCountdownDigits() {
    // The chronometer shows the time; the body is only what comes next.
    val spec = RestCountdownSpecs.build(now + 61_000, now, "Rest", "Next: Seated row")!!
    assertTrue(!Regex("\\d:\\d\\d").containsMatchIn(spec.title + spec.body))
  }

  @Test
  fun oneNotificationIdSoShowReplacesAndClearCancels() {
    val a = RestCountdownSpecs.build(now + 90_000, now, "Rest", "a")!!
    val b = RestCountdownSpecs.build(now + 30_000, now, "Rest", "b")!!
    assertEquals(a.notificationId, b.notificationId)
  }

  @Test
  fun aRunningWorkoutCountsUpFromItsBaseAndNeverTimesOut() {
    val spec = WorkoutSpecs.running(now - 754_000, "Walk", "Paused 0 min")
    assertEquals("workout", spec.channelId)
    assertEquals(WorkoutSpecs.NOTIFICATION_ID, spec.notificationId)
    assertTrue(spec.notificationId != RestCountdownSpecs.NOTIFICATION_ID)
    assertEquals(now - 754_000, spec.whenMs)
    assertTrue(spec.usesChronometer)
    assertTrue(!spec.chronometerCountDown)
    assertEquals(0L, spec.timeoutAfterMs)
    assertTrue(spec.ongoing)
    assertTrue(spec.silent)
    assertEquals(NotificationCompat.VISIBILITY_PRIVATE, spec.visibility)
  }

  @Test
  fun aPausedWorkoutShowsNoTime() {
    val spec = WorkoutSpecs.paused("Walk · paused", "12:34")
    assertTrue(!spec.usesChronometer)
    assertTrue(!spec.showWhen)
    assertEquals(0L, spec.timeoutAfterMs)
    assertTrue(spec.ongoing)
  }
}

class WorkoutTrackingSpecTest {
  @Test
  fun startsOnlyFromTheForegroundWithAPermission() {
    assertTrue(StartGuard.allowed(inForeground = true, hasPermission = true))
    assertFalse(StartGuard.allowed(inForeground = false, hasPermission = true))
    assertFalse(StartGuard.allowed(inForeground = true, hasPermission = false))
  }

  @Test
  fun theTrackingNotificationIsPrivateAndCarriesNoPosition() {
    val spec = WorkoutSpecs.tracking(1_000L, "Run", WorkoutText.line(2961.0, 2.915, ride = false, metric = false))
    assertEquals("workout", spec.channelId)
    assertEquals(WorkoutSpecs.NOTIFICATION_ID, spec.notificationId)
    assertEquals("Run", spec.title)
    assertEquals("1.84 mi · 9:12 /mi", spec.body)
    assertEquals(0, spec.visibility) // VISIBILITY_PRIVATE: redacted on the lock screen
    assertTrue(spec.silent)
    assertTrue(spec.onlyAlertOnce)
    assertFalse(Regex("""-?\d+\.\d{4,}""").containsMatchIn(spec.title + spec.body)) // no coordinate-like number
  }
}
