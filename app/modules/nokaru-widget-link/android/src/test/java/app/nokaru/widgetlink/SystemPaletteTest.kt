package app.nokaru.widgetlink

import org.junit.Assert.assertEquals
import org.junit.Test

/** #1020: colours go to JS as #RRGGBB, alpha dropped. */
class SystemPaletteTest {
  @Test
  fun hexDropsAlphaAndPads() {
    assertEquals("#112233", SystemPalette.hex(0xFF112233.toInt()))
    assertEquals("#000000", SystemPalette.hex(0xFF000000.toInt()))
    assertEquals("#0000FF", SystemPalette.hex(0x800000FF.toInt()))
  }
}
