package app.nokaru.widgetlink

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetClickPolicyTest {
  @Test
  fun aCurrentTapOpensTrustedWithoutRedraw() {
    assertEquals(WidgetClickPolicy.Plan(open = true, trusted = true, redraw = false), WidgetClickPolicy.plan(false, false))
  }

  @Test
  fun theFirstTapAfterPlacingOrResizingStillOpensTheApp() {
    // The size was corrected from the tap's bounds: open (untrusted) and redraw, never swallow.
    assertEquals(WidgetClickPolicy.Plan(open = true, trusted = false, redraw = true), WidgetClickPolicy.plan(true, false))
  }

  @Test
  fun aTapOnOverlaysForAnOlderSizeStillOpensTheApp() {
    assertEquals(WidgetClickPolicy.Plan(open = true, trusted = false, redraw = true), WidgetClickPolicy.plan(false, true))
    assertEquals(WidgetClickPolicy.Plan(open = true, trusted = false, redraw = true), WidgetClickPolicy.plan(true, true))
  }

  @Test
  fun everyCaseOpensTheApp() {
    for (c in listOf(true, false)) for (o in listOf(true, false)) assertTrue(WidgetClickPolicy.plan(c, o).open)
  }

  @Test
  fun linksAreTheWhitelistOnly() {
    assertEquals(
      mapOf(
        "meal" to "nokaru://today?action=meal",
        "water" to "nokaru://today?action=water",
        "weight" to "nokaru://today?action=weight",
        "start" to "nokaru://move?action=start",
      ),
      WidgetLinks.LINKS,
    )
  }

  @Test
  fun tokenShape() {
    assertTrue(WidgetLinks.isToken("ab".repeat(32)))
    assertFalse(WidgetLinks.isToken(null))
    assertFalse(WidgetLinks.isToken("ab".repeat(31)))
    assertFalse(WidgetLinks.isToken("AB".repeat(32)))
    assertFalse(WidgetLinks.isToken("ab".repeat(32) + "0"))
  }

  @Test
  fun aStampedLaunchKeepsItsIdAcrossARecreate() {
    // The relaunched activity gets the same intent, already stamped: same id, nothing new stamped.
    assertEquals("first" to false, LaunchKeys.resolve("first") { error("no new id for a stamped intent") })
  }

  @Test
  fun aNewLaunchGetsANewIdToStamp() {
    var n = 0
    val newId = { "id" + (++n) }
    assertEquals("id1" to true, LaunchKeys.resolve(null, newId))
    assertEquals("id2" to true, LaunchKeys.resolve("", newId))
  }

  @Test
  fun anAppUpdateRedrawsTheWidget() {
    // The update cancelled the buttons' PendingIntents: redraw before the first tap
    assertTrue(RedrawOnUpdate.wants("android.intent.action.MY_PACKAGE_REPLACED"))
  }

  @Test
  fun nothingElseRedrawsFromThatReceiver() {
    for (a in listOf(null, "", "android.intent.action.PACKAGE_REPLACED", "android.appwidget.action.APPWIDGET_UPDATE", "app.nokaru.WIDGET_CLICK")) {
      assertFalse(RedrawOnUpdate.wants(a))
    }
  }

  @Test
  fun aWidgetLaunchReportsItsLink() {
    // The first tap after an update: expo-router's read timed out, JS asks for the launch link
    for (link in WidgetLinks.LINKS.values) {
      assertEquals(link, LaunchUris.launchUri("android.intent.action.VIEW", link, 0))
    }
    assertEquals("nokaru:///?focus=log", LaunchUris.launchUri("android.intent.action.VIEW", "nokaru:///?focus=log", 0))
    // Other flags (NEW_TASK, CLEAR_TOP from the widget's PendingIntent) don't matter
    assertEquals("nokaru://today?action=meal", LaunchUris.launchUri("android.intent.action.VIEW", "nokaru://today?action=meal", 0x10000000 or 0x04000000))
  }

  @Test
  fun aLaunchWithoutALinkReportsNone() {
    // The launcher icon: MAIN, no data. Never an earlier launch's link.
    assertNull(LaunchUris.launchUri("android.intent.action.MAIN", null, 0))
    assertNull(LaunchUris.launchUri(null, null, 0))
    assertNull(LaunchUris.launchUri("android.intent.action.VIEW", null, 0))
    assertNull(LaunchUris.launchUri("android.intent.action.VIEW", "", 0))
  }

  @Test
  fun onlyAViewIntentCounts() {
    assertNull(LaunchUris.launchUri("android.intent.action.MAIN", "nokaru://today?action=meal", 0))
    assertNull(LaunchUris.launchUri("android.nfc.action.NDEF_DISCOVERED", "nokaru://today?action=meal", 0))
  }

  @Test
  fun onlyTheAppsOwnSchemeCounts() {
    for (uri in listOf("https://example.com/today?action=meal", "exp+nokaru://today", "nokarux://today", "NOKARU://today", "today?action=meal")) {
      assertNull(uri, LaunchUris.launchUri("android.intent.action.VIEW", uri, 0))
    }
  }

  @Test
  fun aLaunchReopenedFromRecentsReportsNone() {
    // FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY: the old widget intent re-delivered from recents
    assertEquals(0x00100000, LaunchUris.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
    assertNull(LaunchUris.launchUri("android.intent.action.VIEW", "nokaru://today?action=meal", 0x00100000))
    assertNull(LaunchUris.launchUri("android.intent.action.VIEW", "nokaru://today?action=meal", 0x00100000 or 0x10000000))
  }

  @Test
  fun onlyTheLauncherActivityIsWatched() {
    assertTrue(LaunchUris.isLaunchActivity("app.nokaru.MainActivity", "app.nokaru.MainActivity"))
    assertFalse(LaunchUris.isLaunchActivity("app.nokaru.OtherActivity", "app.nokaru.MainActivity"))
    assertFalse(LaunchUris.isLaunchActivity("app.nokaru.MainActivity", null))
    assertFalse(LaunchUris.isLaunchActivity(null, null))
  }

  @Test
  fun theWidgetNameIsTheReceiversSimpleName() {
    assertEquals(QuickLog::class.java.simpleName, QuickLogWidget.NAME)
  }
}
