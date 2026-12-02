package app.nokaru.widgetlink

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock

/**
 * The quick-log widget's links and the extras that mark a real widget tap. The click payload is
 * never trusted: it may only name an action from [LINKS] (the URI is built here, not read from it),
 * and the token is passed on only if it has the token's shape. JS compares it with the stored token
 * (src/features/widget/links.ts). The same table lives there as WIDGET_LINKS.
 */
object WidgetLinks {
  /** The widget's custom click action (src/features/widget/QuickLogWidget.tsx WIDGET_CLICK_ACTION). */
  const val CLICK_ACTION = "NOKARU_OPEN"
  /** The library's "open the app" action (the signed-out face): handled here too, see QuickLog. */
  const val OPEN_APP = "OPEN_APP"

  /** Intent extras on the activity intent: never part of the nokaru:// URI. */
  const val EXTRA_TOKEN = "app.nokaru.widget.TOKEN"
  const val EXTRA_ISSUED_AT = "app.nokaru.widget.ISSUED_AT"

  val LINKS: Map<String, String> = mapOf(
    "meal" to "nokaru://today?action=meal",
    "water" to "nokaru://today?action=water",
    "weight" to "nokaru://today?action=weight",
    "start" to "nokaru://move?action=start",
  )

  private val TOKEN = Regex("^[0-9a-f]{64}$")

  /** Whether [value] has the token's shape (64 lowercase hex characters). */
  fun isToken(value: String?): Boolean = value != null && TOKEN.matches(value)

  /**
   * The activity intent for a tap, or null when the payload names no known action. [trusted]
   * false: no token extra (the tap only opens the screen).
   */
  fun buildIntent(context: Context, data: Bundle?, now: Long, trusted: Boolean = true): Intent? {
    val action = data?.get("action") as? String ?: return null
    val uri = LINKS[action] ?: return null
    // Our own launcher activity, explicitly: no other app can answer it.
    val component = context.packageManager.getLaunchIntentForPackage(context.packageName)?.component ?: return null
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uri))
      .setComponent(component)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val token = data.get("token") as? String
    if (trusted && isToken(token)) {
      intent.putExtra(EXTRA_TOKEN, token)
      intent.putExtra(EXTRA_ISSUED_AT, now)
    }
    return intent
  }

  /** Opens the app for a tap. Every failure is swallowed: a tap never crashes the receiver. */
  fun open(context: Context, data: Bundle?, trusted: Boolean = true) {
    try {
      val intent = buildIntent(context, data, SystemClock.elapsedRealtime(), trusted) ?: return
      context.startActivity(intent)
    } catch (_: RuntimeException) {
      // No activity to open (being updated, disabled): nothing happens.
    }
  }

  /** Opens the app on its launch screen, as the library's OPEN_APP does. Never throws. */
  fun openApp(context: Context) {
    try {
      val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: RuntimeException) {
      // No activity to open: nothing happens.
    }
  }

  /**
   * The widget extras of [intent] for JS, or null: none, malformed, an intent re-delivered from
   * recents (a relaunch must never repeat a tap), or a clock that went backwards.
   */
  fun readLaunch(intent: Intent?, now: Long): Map<String, Any>? {
    if (intent == null) return null
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
    val token = intent.getStringExtra(EXTRA_TOKEN) ?: return null
    if (!isToken(token)) return null
    val issuedAt = intent.getLongExtra(EXTRA_ISSUED_AT, -1L)
    val age = now - issuedAt
    if (issuedAt < 0 || age < 0) return null
    val uri = intent.dataString ?: return null
    return mapOf("uri" to uri, "token" to token, "ageMs" to age.toDouble())
  }

  /** Removes the widget extras from [intent]. */
  fun strip(intent: Intent?) {
    intent?.removeExtra(EXTRA_TOKEN)
    intent?.removeExtra(EXTRA_ISSUED_AT)
  }
}
