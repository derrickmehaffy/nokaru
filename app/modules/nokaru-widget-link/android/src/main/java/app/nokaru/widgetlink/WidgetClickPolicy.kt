package app.nokaru.widgetlink

/**
 * What a quick-log tap does, from the library's size checks. Pure, so it's unit-tested
 * (src/test/.../WidgetClickPolicyTest.kt).
 *
 * Every tap opens the app (single tap = single action, COMMON §3): the link comes only from the
 * whitelist, so the widget's size can't change where it goes. A stale tap (the first after placing
 * or resizing: the picture and the hit areas may have been drawn for another size, so the finger
 * may have been over a different button than the one that fired) is opened **untrusted** (no
 * token), so it can only open a screen, never write (App 2's "+ Water"), and the widget is redrawn.
 */
object WidgetClickPolicy {
  data class Plan(val open: Boolean, val trusted: Boolean, val redraw: Boolean)

  /** [sizeCorrected]: the tap's bounds changed the stored size. [outdated]: overlays for an older size. */
  fun plan(sizeCorrected: Boolean, outdated: Boolean): Plan {
    val stale = sizeCorrected || outdated
    return Plan(open = true, trusted = !stale, redraw = stale)
  }
}
