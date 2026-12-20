package app.nokaru.widgetlink

import android.content.Context
import android.os.Build

/**
 * The system's dynamic colours (Material You, Android 12+), as #RRGGBB, for the widgets (#1020):
 * react-native-android-widget takes hex colours only, so the tones are read here and passed in.
 * Four roles per theme, the same ones the app palette gives the widgets. Null below Android 12
 * (no dynamic colours) or if a colour can't be read; JS then keeps the app palette. Reads only.
 */
object SystemPalette {
  /** role -> (light tone, dark tone), as android.R.color.system_* resources. */
  private val ROLES: List<Triple<String, Int, Int>> by lazy {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) emptyList()
    else listOf(
      Triple("surface", android.R.color.system_neutral1_50, android.R.color.system_neutral1_900),
      Triple("surface2", android.R.color.system_accent2_100, android.R.color.system_neutral2_800),
      Triple("accent", android.R.color.system_accent1_600, android.R.color.system_accent1_200),
      Triple("text", android.R.color.system_neutral1_900, android.R.color.system_neutral1_50),
    )
  }

  fun hex(argb: Int): String = String.format(java.util.Locale.ROOT, "#%06X", argb and 0xFFFFFF)

  fun read(context: Context): Map<String, Map<String, String>>? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
    return try {
      val light = mutableMapOf<String, String>()
      val dark = mutableMapOf<String, String>()
      for ((role, lightRes, darkRes) in ROLES) {
        light[role] = hex(context.getColor(lightRes))
        dark[role] = hex(context.getColor(darkRes))
      }
      mapOf("light" to light, "dark" to dark)
    } catch (_: RuntimeException) {
      null
    }
  }
}
