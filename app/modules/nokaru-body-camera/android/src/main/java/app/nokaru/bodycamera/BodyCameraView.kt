package app.nokaru.bodycamera

import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.media.ExifInterface
import android.net.Uri
import android.util.Size
import android.view.Surface
import android.view.TextureView
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.UUID
import kotlin.math.max

/**
 * The in-app capture view for progress photos (C2, C3):
 * - CameraX `Preview` onto our own TextureView, and `ImageCapture` with `OutputFileOptions` to a
 *   File in `cacheDir/body-capture`: never a MediaStore URI or ContentValues. No video or audio.
 * - The preview is only drawn, never written anywhere.
 * - Its own lifecycle: the use cases are bound while the view is attached and the app is in the
 *   foreground, and unbound when the app goes to the background or the view goes away. On
 *   [release] (unmount) they're unbound and the lifecycle is destroyed, so the camera is closed.
 * Nothing is logged.
 */
class BodyCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext), LifecycleOwner {
  private val registry = LifecycleRegistry(this)
  override val lifecycle: Lifecycle
    get() = registry

  private val onReady by EventDispatcher()
  private val onCameraError by EventDispatcher()

  private val textureView = TextureView(context)
  private val mainExecutor = ContextCompat.getMainExecutor(context)
  private var provider: ProcessCameraProvider? = null
  private var preview: Preview? = null
  private var capture: ImageCapture? = null
  private var bufferSize: Size? = null
  private var lens = CameraSelector.LENS_FACING_BACK
  private var released = false
  private var observed: Lifecycle? = null

  /** The app going to the background unbinds the camera; coming back binds it again. */
  private val appObserver = LifecycleEventObserver { _, event ->
    when (event) {
      Lifecycle.Event.ON_START -> start()
      Lifecycle.Event.ON_STOP -> stop()
      else -> Unit
    }
  }

  init {
    registry.currentState = Lifecycle.State.CREATED
    addView(textureView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    textureView.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
      override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) = start()
      override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) = updateTransform()
      override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
        stop()
        return true
      }
      override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (released) return
    val activity = appContext.currentActivity as? LifecycleOwner
    observed = activity?.lifecycle
    observed?.addObserver(appObserver)
    start()
  }

  override fun onDetachedFromWindow() {
    stop()
    observed?.removeObserver(appObserver)
    observed = null
    super.onDetachedFromWindow()
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    super.onLayout(changed, l, t, r, b)
    // React Native sizes this view but never measures native children: do it here
    textureView.measure(MeasureSpec.makeMeasureSpec(r - l, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(b - t, MeasureSpec.EXACTLY))
    textureView.layout(0, 0, r - l, b - t)
    updateTransform()
  }

  fun setFacing(facing: String) {
    val next = if (facing == "front") CameraSelector.LENS_FACING_FRONT else CameraSelector.LENS_FACING_BACK
    if (next == lens) return
    lens = next
    // Rebind on the new lens, also after a failed one (no front camera: the app switches back)
    if (!released && isAttachedToWindow) {
      stop()
      start()
    }
  }

  private fun foreground(): Boolean = observed?.currentState?.isAtLeast(Lifecycle.State.STARTED) ?: true

  private fun start() {
    if (released || !isAttachedToWindow || !textureView.isAvailable || !foreground() || preview != null) return
    registry.currentState = Lifecycle.State.RESUMED
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      try {
        val p = future.get()
        provider = p
        bind(p)
      } catch (_: Throwable) {
        onCameraError(mapOf("error" to "unavailable"))
      }
    }, mainExecutor)
  }

  private fun bind(p: ProcessCameraProvider) {
    if (released || preview != null || registry.currentState != Lifecycle.State.RESUMED) return
    val selector = CameraSelector.Builder().requireLensFacing(lens).build()
    if (!p.hasCamera(selector)) {
      onCameraError(mapOf("error" to "no_camera"))
      return
    }
    val rotation = display?.rotation ?: Surface.ROTATION_0
    val pv = Preview.Builder().setTargetRotation(rotation).build()
    val ic = ImageCapture.Builder()
      .setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
      .setTargetRotation(rotation)
      .build()
    pv.setSurfaceProvider(mainExecutor) { request ->
      val texture = textureView.surfaceTexture
      if (texture == null) {
        request.willNotProvideSurface()
        return@setSurfaceProvider
      }
      texture.setDefaultBufferSize(request.resolution.width, request.resolution.height)
      bufferSize = request.resolution
      val surface = Surface(texture)
      request.provideSurface(surface, mainExecutor) { surface.release() }
      updateTransform()
    }
    try {
      p.bindToLifecycle(this, selector, pv, ic)
      preview = pv
      capture = ic
      onReady(mapOf("facing" to if (lens == CameraSelector.LENS_FACING_FRONT) "front" else "back"))
    } catch (_: Throwable) {
      onCameraError(mapOf("error" to "unavailable"))
    }
  }

  /** Unbinds our use cases (the camera closes) and parks the lifecycle. */
  private fun stop() {
    val p = provider
    val pv = preview
    val ic = capture
    preview = null
    capture = null
    try {
      if (p != null && pv != null && ic != null) p.unbind(pv, ic)
    } catch (_: Throwable) {
      // Already unbound.
    }
    if (registry.currentState != Lifecycle.State.DESTROYED) registry.currentState = Lifecycle.State.CREATED
  }

  /** Unmount: unbind, and destroy the lifecycle so this view never binds again. */
  fun release() {
    if (released) return
    stop()
    released = true
    observed?.removeObserver(appObserver)
    observed = null
    registry.currentState = Lifecycle.State.DESTROYED
  }

  /**
   * The TextureView draws the camera buffer stretched over the view (the SurfaceTexture already
   * turns it for the sensor). This crops it to fill the view without distortion, and turns it for
   * a rotated display.
   */
  private fun updateTransform() {
    val size = bufferSize ?: return
    val vw = textureView.width.toFloat()
    val vh = textureView.height.toFloat()
    if (vw <= 0f || vh <= 0f) return
    val rotation = display?.rotation ?: Surface.ROTATION_0
    val matrix = Matrix()
    val cx = vw / 2f
    val cy = vh / 2f
    // The buffer is landscape (width > height); upright on a portrait display it's height × width
    val bw = max(size.width, size.height).toFloat()
    val bh = minOf(size.width, size.height).toFloat()
    if (rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270) {
      val viewRect = RectF(0f, 0f, vw, vh)
      val bufferRect = RectF(0f, 0f, bh, bw)
      bufferRect.offset(cx - bufferRect.centerX(), cy - bufferRect.centerY())
      matrix.setRectToRect(viewRect, bufferRect, Matrix.ScaleToFit.FILL)
      val scale = max(vh / bh, vw / bw)
      matrix.postScale(scale, scale, cx, cy)
      matrix.postRotate(90f * (rotation - 2), cx, cy)
    } else {
      val scale = max(vw / bh, vh / bw)
      matrix.setScale(bh * scale / vw, bw * scale / vh, cx, cy)
      if (rotation == Surface.ROTATION_180) matrix.postRotate(180f, cx, cy)
    }
    textureView.setTransform(matrix)
  }

  /** A still to `cacheDir/body-capture/<uuid>.jpg`: `{ uri }`, or `{ error }`. Never rejects. */
  fun takePhoto(promise: Promise) {
    val ic = capture
    if (ic == null || released) {
      promise.resolve(mapOf("error" to "not_ready"))
      return
    }
    val file: File
    try {
      val dir = File(context.cacheDir, CAPTURE_DIR)
      dir.mkdirs()
      file = File(dir, "${UUID.randomUUID()}.jpg")
      ic.targetRotation = display?.rotation ?: Surface.ROTATION_0
    } catch (_: Throwable) {
      promise.resolve(mapOf("error" to "failed"))
      return
    }
    val options = ImageCapture.OutputFileOptions.Builder(file).build()
    ic.takePicture(
      options,
      mainExecutor,
      object : ImageCapture.OnImageSavedCallback {
        override fun onImageSaved(output: ImageCapture.OutputFileResults) {
          val (w, h) = uprightSize(file)
          promise.resolve(mapOf("uri" to Uri.fromFile(file).toString(), "width" to w, "height" to h))
        }

        override fun onError(exception: ImageCaptureException) {
          try {
            file.delete()
          } catch (_: Throwable) {
            // The capture folder is cleared with every wipe.
          }
          promise.resolve(mapOf("error" to "failed"))
        }
      },
    )
  }

  /**
   * The still's size as it will look upright (its EXIF orientation applied), so the app can resize
   * it (QA 1 on #475: camera photos were kept at full size). 0 × 0 when unreadable: the app then
   * measures it itself.
   */
  private fun uprightSize(file: File): Pair<Int, Int> =
    try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(file.path, bounds)
      val turned = when (ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_ROTATE_90, ExifInterface.ORIENTATION_ROTATE_270, ExifInterface.ORIENTATION_TRANSPOSE, ExifInterface.ORIENTATION_TRANSVERSE -> true
        else -> false
      }
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0) 0 to 0 else if (turned) bounds.outHeight to bounds.outWidth else bounds.outWidth to bounds.outHeight
    } catch (_: Throwable) {
      0 to 0
    }

  companion object {
    const val CAPTURE_DIR = "body-capture"
  }
}
