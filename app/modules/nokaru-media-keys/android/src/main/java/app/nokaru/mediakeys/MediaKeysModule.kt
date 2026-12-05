package app.nokaru.mediakeys

import android.content.Context
import android.media.AudioManager
import android.view.KeyEvent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Music buttons on the gym screens (media controls level 1): play or pause, next and previous, sent
 * as media key presses to whichever app is playing, through AudioManager.dispatchMediaKeyEvent. No
 * permission, no service, no MediaSession and no notification listener: nothing is read, so the app
 * never knows what is playing or whether it is. Every failure is swallowed (false), never a crash.
 */
class MediaKeysModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NokaruMediaKeys")

    /** One press (down, then up) of `key`: "playPause", "next" or "previous". False if nothing was sent. */
    Function("send") { key: String ->
      val code = MediaKeys.keyCode(key) ?: return@Function false
      val ctx = appContext.reactContext ?: return@Function false
      try {
        val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return@Function false
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
        true
      } catch (_: Exception) {
        // No audio service, or the system refused the key: nothing happens.
        false
      }
    }
  }
}
