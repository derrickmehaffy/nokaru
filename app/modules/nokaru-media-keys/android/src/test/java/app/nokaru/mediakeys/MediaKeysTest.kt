package app.nokaru.mediakeys

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MediaKeysTest {
  @Test
  fun eachButtonSendsItsMediaKey() {
    assertEquals(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, MediaKeys.keyCode("playPause"))
    assertEquals(KeyEvent.KEYCODE_MEDIA_NEXT, MediaKeys.keyCode("next"))
    assertEquals(KeyEvent.KEYCODE_MEDIA_PREVIOUS, MediaKeys.keyCode("previous"))
  }

  @Test
  fun theCodesAreAndroidsMediaKeys() {
    // Fixed by the platform (KeyEvent): 85, 87 and 88.
    assertEquals(85, MediaKeys.keyCode("playPause"))
    assertEquals(87, MediaKeys.keyCode("next"))
    assertEquals(88, MediaKeys.keyCode("previous"))
  }

  @Test
  fun anythingElseSendsNothing() {
    assertNull(MediaKeys.keyCode(""))
    assertNull(MediaKeys.keyCode("play"))
    assertNull(MediaKeys.keyCode("PLAYPAUSE"))
    assertNull(MediaKeys.keyCode("volumeUp"))
  }
}
