package app.nokaru.speech

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executor

/**
 * Voice logging (#384 P12), on-device speech recognition only (security's conditions for 1.5):
 * - Only Android's on-device recognizer (API 31+). Never the online system service, so audio
 *   never leaves the phone. Without one, `availability` says so and the app hides the mic.
 * - On API 33+ a language counts as available only when its model is already installed
 *   (`checkRecognitionSupport`). This module never calls `triggerModelDownload`. On API 31–32
 *   there's no way to know without starting, so it reports "unknown" and the app hides the mic.
 * - No audio is kept or written: `onBufferReceived` is ignored. The text goes to JS as events,
 *   and nothing here logs it.
 * - It stops when the activity leaves the foreground and is destroyed with the module. JS also
 *   stops it on blur, unmount and after a time limit.
 * Every failure becomes an `onError` event or a false/"none" answer, never a crash.
 */
class SpeechModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null

  private fun context() = appContext.reactContext

  private fun intentFor(locale: String): Intent =
    Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale)
      putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
      putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
    }

  /** Tears the recognizer down (main thread). Safe to call twice. */
  private fun release() {
    val r = recognizer ?: return
    recognizer = null
    try {
      r.cancel()
    } catch (_: RuntimeException) {
    }
    try {
      r.destroy()
    } catch (_: RuntimeException) {
    }
  }

  private fun firstText(bundle: Bundle?): String =
    bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim() ?: ""

  private fun errorCode(error: Int): String =
    when (error) {
      SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no_speech"
      SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "permission"
      SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy"
      SpeechRecognizer.ERROR_AUDIO -> "audio"
      // 12, 13: the language isn't supported or its model isn't installed (never downloaded here)
      12, 13 -> "language"
      else -> "other"
    }

  override fun definition() = ModuleDefinition {
    Name("NokaruSpeech")
    Events("onPartial", "onResult", "onError", "onEnd")

    /**
     * "available": on-device recognition with `locale`'s model installed. "none": no on-device
     * recognizer, or the language isn't installed. "unknown": API 31–32 (can't tell without
     * starting); the app treats it as not available.
     */
    AsyncFunction("availability") { locale: String, promise: Promise ->
      val ctx = context()
      if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        promise.resolve("none")
        return@AsyncFunction
      }
      main.post {
        try {
          if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)) {
            promise.resolve("none")
            return@post
          }
          if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            promise.resolve("unknown")
            return@post
          }
          val probe = SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
          val direct = Executor { it.run() }
          probe.checkRecognitionSupport(
            intentFor(locale),
            direct,
            object : RecognitionSupportCallback {
              override fun onSupportResult(support: RecognitionSupport) {
                // The same tag ("en-US"), or the same language ("en-GB" for "en-US")
                val lang = locale.substringBefore('-').lowercase()
                val installed = support.installedOnDeviceLanguages.any { it.equals(locale, ignoreCase = true) || it.substringBefore('-').lowercase() == lang }
                main.post { probe.destroy() }
                promise.resolve(if (installed) "available" else "none")
              }

              override fun onError(error: Int) {
                main.post { probe.destroy() }
                promise.resolve("none")
              }
            },
          )
        } catch (_: RuntimeException) {
          promise.resolve("none")
        }
      }
    }

    /** Starts listening once. The app must already hold RECORD_AUDIO (checked again here). */
    Function("start") { locale: String ->
      val ctx = context()
      // Every way out ends with onEnd, so the app never stays on "Listening…" (QA 1 on #390)
      if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        sendEvent("onError", mapOf("code" to "unavailable"))
        sendEvent("onEnd", emptyMap<String, Any>())
        return@Function
      }
      if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        sendEvent("onError", mapOf("code" to "permission"))
        sendEvent("onEnd", emptyMap<String, Any>())
        return@Function
      }
      main.post {
        release()
        try {
          val r = SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
          recognizer = r
          r.setRecognitionListener(
            object : RecognitionListener {
              override fun onReadyForSpeech(params: Bundle?) {}

              override fun onBeginningOfSpeech() {}

              override fun onRmsChanged(rmsdB: Float) {}

              // Raw audio: never kept or forwarded
              override fun onBufferReceived(buffer: ByteArray?) {}

              override fun onEndOfSpeech() {}

              override fun onError(error: Int) {
                release()
                sendEvent("onError", mapOf("code" to errorCode(error)))
                sendEvent("onEnd", emptyMap<String, Any>())
              }

              override fun onResults(results: Bundle?) {
                val text = firstText(results)
                release()
                sendEvent("onResult", mapOf("text" to text))
                sendEvent("onEnd", emptyMap<String, Any>())
              }

              override fun onPartialResults(partialResults: Bundle?) {
                val text = firstText(partialResults)
                if (text.isNotEmpty()) sendEvent("onPartial", mapOf("text" to text))
              }

              override fun onEvent(eventType: Int, params: Bundle?) {}
            },
          )
          r.startListening(intentFor(locale))
        } catch (_: RuntimeException) {
          release()
          sendEvent("onError", mapOf("code" to "other"))
          sendEvent("onEnd", emptyMap<String, Any>())
        }
      }
    }

    /** Stops listening and keeps what was heard so far (the final result still arrives). */
    Function("stop") {
      main.post {
        try {
          recognizer?.stopListening()
        } catch (_: RuntimeException) {
          release()
        }
      }
      Unit
    }

    /** Stops at once and drops the session (blur, unmount, the time limit, background). */
    Function("cancel") {
      main.post { release() }
      Unit
    }

    OnActivityEntersBackground { main.post { release() } }

    OnDestroy { main.post { release() } }
  }
}
