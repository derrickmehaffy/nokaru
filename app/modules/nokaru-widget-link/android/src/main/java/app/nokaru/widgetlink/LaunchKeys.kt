package app.nokaru.widgetlink

/**
 * One id per launch intent, so JS can consume a launch link's one-shot params (Today's focus, a
 * widget action) once per launch, not once per mount (QA 1: a recreate for a font, dark mode or
 * display size change re-read the launch link and focused again).
 *
 * The id is stamped on the activity's intent the first time it's asked for. A recreate keeps the
 * same Intent object (ActivityThread hands the relaunched activity the old one's intent), so it
 * keeps its id; a new launch is a new intent and gets a new id. Pure, so it's unit-tested
 * (src/test/.../WidgetClickPolicyTest.kt).
 */
object LaunchKeys {
  /** The intent extra holding the id. Not part of the nokaru:// URI; nothing else reads it. */
  const val EXTRA_LAUNCH_ID = "app.nokaru.LAUNCH_ID"

  /** The id to report: [stamped] if the intent has one, else a new one that the caller stamps. */
  fun resolve(stamped: String?, newId: () -> String): Pair<String, Boolean> =
    if (!stamped.isNullOrEmpty()) stamped to false else newId() to true
}
