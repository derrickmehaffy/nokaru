package app.nokaru.mediakeys

import android.view.KeyEvent

/**
 * The music buttons' keys, as plain values: a pure mapping, unit-tested on the JVM. The KeyEvent
 * codes are compile-time constants, inlined, so the test loads no Android class.
 */
object MediaKeys {
  /** The key code for a button JS names, or null for anything else (nothing is sent). */
  fun keyCode(key: String): Int? = when (key) {
    "playPause" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
    "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
    "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
    else -> null
  }
}
