package app.nokaru.barcode

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.NotFoundException
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.EnumMap
import java.util.concurrent.Callable
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * Barcode scanning (#384 P9), security's conditions for option (c):
 * - Decodes a still photo the app's own image picker left in its cache, with ZXing core only:
 *   no camera, no network, no Google component.
 * - Only a `file://` URI inside the app's cache directory, at most [MAX_BYTES]; anything else is
 *   refused unread.
 * - Downsampled to at most [MAX_SIDE] px on the long edge (`inSampleSize`), never decoded whole.
 * - Product barcodes only: EAN-13, EAN-8, UPC-A and UPC-E. No QR or Data Matrix, so no URL, text or
 *   Wi-Fi payloads.
 * - On a worker thread with a [TIMEOUT_MS] limit. Any failure (an OOM included) is an error code,
 *   never a crash.
 * - The photo is deleted in `finally`, on every path. It's never uploaded or kept.
 * The answer is `{ text }` (the decoded digits; JS checks them as a GTIN) or `{ error }`.
 */
class BarcodeModule : Module() {
  private val worker: ExecutorService = Executors.newSingleThreadExecutor()

  private class Refused(val code: String) : Exception(code)

  private fun decodeFile(file: File): String {
    if (!file.isFile) throw Refused("not_allowed")
    if (file.length() > MAX_BYTES) throw Refused("too_big")
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw Refused("not_image")
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > MAX_SIDE) sample *= 2
    val opts = BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.RGB_565
    }
    val bitmap = BitmapFactory.decodeFile(file.path, opts) ?: throw Refused("not_image")
    try {
      return read(bitmap) ?: readRotated(bitmap) ?: throw Refused("not_found")
    } finally {
      bitmap.recycle()
    }
  }

  private fun read(bitmap: Bitmap): String? {
    val w = bitmap.width
    val h = bitmap.height
    val pixels = IntArray(w * h)
    bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
    val hints = EnumMap<DecodeHintType, Any>(DecodeHintType::class.java)
    hints[DecodeHintType.POSSIBLE_FORMATS] = FORMATS
    hints[DecodeHintType.TRY_HARDER] = true
    return try {
      MultiFormatReader().decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(w, h, pixels))), hints).text
    } catch (_: NotFoundException) {
      null
    }
  }

  /** A barcode photographed sideways: one more read, turned a quarter. */
  private fun readRotated(bitmap: Bitmap): String? {
    val turned = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, Matrix().apply { postRotate(90f) }, false)
    return try {
      read(turned)
    } finally {
      if (turned !== bitmap) turned.recycle()
    }
  }

  override fun definition() = ModuleDefinition {
    Name("NokaruBarcode")

    AsyncFunction("decode") { uri: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction mapOf("error" to "unavailable")
      var file: File? = null
      try {
        // A plain file:// path only (no android.net or java.net here: the module has no network code);
        // the picker's cache paths have no escapes, so anything with one is refused unread
        if (!uri.startsWith(FILE_SCHEME) || uri.contains('%')) return@AsyncFunction mapOf("error" to "not_allowed")
        val f = File(uri.removePrefix(FILE_SCHEME)).canonicalFile
        val cache = ctx.cacheDir.canonicalFile
        if (!f.path.startsWith(cache.path + File.separator)) return@AsyncFunction mapOf("error" to "not_allowed")
        file = f
        val task = worker.submit(Callable { decodeFile(f) })
        try {
          mapOf("text" to task.get(TIMEOUT_MS, TimeUnit.MILLISECONDS))
        } catch (_: TimeoutException) {
          task.cancel(true)
          mapOf("error" to "timeout")
        } catch (e: java.util.concurrent.ExecutionException) {
          val cause = e.cause
          mapOf("error" to if (cause is Refused) cause.code else "failed")
        }
      } catch (_: Throwable) {
        mapOf("error" to "failed")
      } finally {
        try {
          file?.delete()
        } catch (_: Throwable) {
        }
      }
    }

    OnDestroy { worker.shutdownNow() }
  }

  companion object {
    const val FILE_SCHEME = "file://"
    const val MAX_SIDE = 2048
    const val MAX_BYTES = 20L * 1024 * 1024
    const val TIMEOUT_MS = 5_000L
    val FORMATS = listOf(BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E)
  }
}
