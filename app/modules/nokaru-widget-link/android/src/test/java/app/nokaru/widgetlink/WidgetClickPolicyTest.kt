package app.nokaru.widgetlink

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
  fun theWidgetNameIsTheReceiversSimpleName() {
    assertEquals(QuickLog::class.java.simpleName, QuickLogWidget.NAME)
  }
}
