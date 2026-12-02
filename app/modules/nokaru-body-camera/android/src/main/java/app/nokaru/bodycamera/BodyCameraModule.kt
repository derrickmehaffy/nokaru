package app.nokaru.bodycamera

import android.content.Context
import android.net.Uri
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.SecureRandom

/**
 * Progress photos (P10 PR B, design 2026-12-02-p10-body-tracking §4), Security's C1–C6:
 * - The capture view ([BodyCameraView]) is CameraX `Preview` plus `ImageCapture`, writing to a File
 *   in `cacheDir/body-capture` only: never MediaStore, never the gallery. No video or audio.
 * - [keep] moves a photo the app has already re-encoded (no metadata) from `cacheDir` into
 *   `noBackupFilesDir/body/<random>.jpg`, the only place progress photos live, and deletes the
 *   source in `finally`, on every path.
 * - Names are 32 random hex digits plus `.jpg`; nothing else is ever read, written or deleted.
 * - No network code, no permission of its own (CAMERA is the app's), no exported component.
 * - Nothing is logged: no paths, dates or poses (S6).
 */
class BodyCameraModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("no context")

  private fun photosDir(): File = File(context.noBackupFilesDir, DIR)

  /** A `file://` URI inside the app's cache folder, or null (refused unread). */
  private fun cacheFile(uri: String): File? {
    val parsed = Uri.parse(uri)
    if (parsed.scheme != "file") return null
    val path = parsed.path ?: return null
    val file = File(path).canonicalFile
    val cache = context.cacheDir.canonicalFile
    return if (file.path.startsWith(cache.path + File.separator) && file.isFile) file else null
  }

  private fun photo(name: String): File? = if (NAME.matches(name)) File(photosDir(), name) else null

  private fun newName(): String {
    val bytes = ByteArray(16)
    SecureRandom().nextBytes(bytes)
    return bytes.joinToString("") { "%02x".format(it) } + ".jpg"
  }

  override fun definition() = ModuleDefinition {
    Name("NokaruBodyCamera")

    /** The folder's `file://` URI, so the app can show a photo by its name. */
    Function("photosUri") {
      Uri.fromFile(photosDir()).toString()
    }

    /**
     * Moves a re-encoded photo from the cache into the photos folder; answers `{ name }` or
     * `{ error }`, never rejects. The source is deleted in `finally`, kept or not.
     */
    AsyncFunction("keep") { src: String, promise: Promise ->
      var source: File? = null
      try {
        val file = cacheFile(src)
        source = file
        when {
          file == null -> promise.resolve(mapOf("error" to "not_allowed"))
          file.length() > MAX_BYTES -> promise.resolve(mapOf("error" to "too_big"))
          else -> {
            val dir = photosDir()
            dir.mkdirs()
            val name = newName()
            file.copyTo(File(dir, name), overwrite = false)
            promise.resolve(mapOf("name" to name))
          }
        }
      } catch (_: Throwable) {
        promise.resolve(mapOf("error" to "failed"))
      } finally {
        try {
          source?.delete()
        } catch (_: Throwable) {
          // Nothing else to do: the cache is swept by [clear] and by the system.
        }
      }
    }

    /** Deletes one photo by name. True when a file was deleted. */
    Function("remove") { name: String ->
      try {
        photo(name)?.delete() ?: false
      } catch (_: Throwable) {
        false
      }
    }

    /** The names of the photos on this phone (for the sweep of files with no row). */
    Function("names") {
      try {
        photosDir().listFiles()?.map { it.name }?.filter { NAME.matches(it) } ?: emptyList()
      } catch (_: Throwable) {
        emptyList<String>()
      }
    }

    /**
     * Deletes every progress photo, and any capture still in the cache (sign-out and every
     * account wipe, S5). Answers how many photos were deleted.
     */
    Function("clear") {
      var deleted = 0
      try {
        photosDir().listFiles()?.forEach { if (it.delete()) deleted++ }
      } catch (_: Throwable) {
        // A file that couldn't be deleted is retried on the next wipe.
      }
      try {
        File(context.cacheDir, BodyCameraView.CAPTURE_DIR).listFiles()?.forEach { it.delete() }
      } catch (_: Throwable) {
        // As above.
      }
      deleted
    }

    View(BodyCameraView::class) {
      Events("onReady", "onCameraError")

      /** "back" (the default) or "front". */
      Prop("facing") { view: BodyCameraView, facing: String ->
        view.setFacing(facing)
      }

      /** Takes a still to the cache: `{ uri }` or `{ error }`, never rejects. */
      AsyncFunction("takePhoto") { view: BodyCameraView, promise: Promise ->
        view.takePhoto(promise)
      }

      OnViewDestroys { view: BodyCameraView ->
        view.release()
      }
    }
  }

  companion object {
    private const val DIR = "body"
    private val NAME = Regex("^[0-9a-f]{32}\\.jpg$")
    private const val MAX_BYTES = 20L * 1024 * 1024
  }
}
