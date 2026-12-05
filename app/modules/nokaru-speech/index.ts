/**
 * Local Expo module (Android only): on-device speech recognition for voice logging (#384 P12).
 * See SpeechModule.kt for what it guarantees. Null where the native module isn't linked (jest,
 * iOS, web, an older dev client): the app then shows no mic (src/features/voice/useVoiceInput.ts).
 */
import { requireOptionalNativeModule, type EventSubscription } from 'expo';

export type SpeechAvailability = 'available' | 'none' | 'unknown';
export type SpeechErrorCode = 'no_speech' | 'permission' | 'busy' | 'audio' | 'language' | 'unavailable' | 'other';

export interface NokaruSpeechEvents {
  onPartial: (e: { text: string }) => void;
  onResult: (e: { text: string }) => void;
  onError: (e: { code: SpeechErrorCode }) => void;
  onEnd: (e: Record<string, never>) => void;
}

export interface NokaruSpeechModule {
  /** Whether on-device recognition for `locale` is ready now (its model installed). */
  availability(locale: string): Promise<SpeechAvailability>;
  /** Starts one session; the app must hold RECORD_AUDIO. */
  start(locale: string): void;
  /** Stops listening; the final result still arrives. */
  stop(): void;
  /** Stops at once and drops the session. */
  cancel(): void;
  addListener<E extends keyof NokaruSpeechEvents>(event: E, listener: NokaruSpeechEvents[E]): EventSubscription;
}

export default requireOptionalNativeModule<NokaruSpeechModule>('NokaruSpeech');
