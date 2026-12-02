/**
 * Voice logging (#384 P12): speak into Today's log box. On-device recognition only
 * (modules/nokaru-speech), under security's conditions for 1.5:
 * - RECORD_AUDIO is asked on the first tap of the mic, never before.
 * - It listens only while the log box is on screen: it's cancelled on blur, unmount and when the
 *   app leaves the foreground, and stopped after {@link MAX_LISTEN_MS}.
 * - What's heard lives in memory only: the partial text in this store, the final text appended
 *   to the log box's draft (itself in memory). Never logged, never in kv.
 * - No on-device model: no mic (nothing is downloaded on its own).
 */
import { Linking, PermissionsAndroid, Platform } from 'react-native';
import { create } from 'zustand';

import Speech, { type SpeechErrorCode } from '../../../modules/nokaru-speech';
import { useLogDraft } from '@/state/draft';

/** A session stops on its own after this long (security: about 60 s). */
export const MAX_LISTEN_MS = 60_000;
/** After asking it to stop, how long to wait for the end before resetting anyway. */
export const END_GRACE_MS = 2_000;

export const VOICE_COPY = {
  mic: 'Speak the meal',
  stop: 'Stop listening',
  listening: 'Listening…',
  noSpeech: "Didn't catch that · try again or type it",
  denied: 'Microphone is off for Nokaru',
  openSettings: 'Open settings',
  failed: "Couldn't listen · type the meal instead",
  language: 'Voice isn’t ready for your language on this phone',
} as const;

type Status = 'checking' | 'hidden' | 'idle' | 'listening';

interface VoiceState {
  status: Status;
  /** What's heard so far, while listening. Memory only. */
  partial: string;
  message: string | null;
  /** Permission was refused for good: the message offers the app's settings. */
  blocked: boolean;
}

export const useVoice = create<VoiceState>()(() => ({ status: 'checking', partial: '', message: null, blocked: false }));

export const speechLocale = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';
  } catch {
    return 'en-US';
  }
};

let checked: Promise<void> | null = null;

/** Once per run: is on-device recognition ready? "unknown" (Android 12) counts as no. */
export function checkVoice(): Promise<void> {
  if (checked) return checked;
  checked = (async () => {
    if (Platform.OS !== 'android' || !Speech) {
      useVoice.setState({ status: 'hidden' });
      return;
    }
    try {
      const a = await Speech.availability(speechLocale());
      useVoice.setState({ status: a === 'available' ? 'idle' : 'hidden' });
    } catch {
      useVoice.setState({ status: 'hidden' });
    }
  })();
  return checked;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let grace: ReturnType<typeof setTimeout> | null = null;
let subs: { remove(): void }[] = [];

function clearSession() {
  if (timer) clearTimeout(timer);
  if (grace) clearTimeout(grace);
  timer = null;
  grace = null;
  for (const s of subs) s.remove();
  subs = [];
}

/** Appends the final text to the log box, after anything already typed. */
function appendToDraft(text: string) {
  const v = text.trim();
  if (!v) return;
  const d = useLogDraft.getState();
  const cur = d.text.trim();
  d.setText((cur ? `${cur} ${v}` : v).slice(0, 500));
}

const messageFor = (code: SpeechErrorCode): string =>
  code === 'no_speech' ? VOICE_COPY.noSpeech : code === 'permission' ? VOICE_COPY.denied : code === 'language' ? VOICE_COPY.language : VOICE_COPY.failed;

/** Asks for the microphone on the first tap. True when granted. */
async function microphone(): Promise<boolean> {
  const perm = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
  if (await PermissionsAndroid.check(perm)) return true;
  const r = await PermissionsAndroid.request(perm);
  if (r === PermissionsAndroid.RESULTS.GRANTED) return true;
  useVoice.setState({ message: VOICE_COPY.denied, blocked: r === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN });
  return false;
}

/** The mic: start listening, or stop (keeping what was heard). */
export async function toggleVoice(): Promise<void> {
  const st = useVoice.getState();
  if (!Speech || st.status === 'hidden' || st.status === 'checking') return;
  if (st.status === 'listening') {
    Speech.stop();
    return;
  }
  useVoice.setState({ message: null, blocked: false });
  if (!(await microphone())) return;
  clearSession();
  subs = [
    Speech.addListener('onPartial', (e) => useVoice.setState({ partial: e.text })),
    Speech.addListener('onResult', (e) => appendToDraft(e.text)),
    Speech.addListener('onError', (e) => useVoice.setState({ message: messageFor(e.code) })),
    Speech.addListener('onEnd', () => {
      clearSession();
      useVoice.setState({ status: 'idle', partial: '' });
    }),
  ];
  timer = setTimeout(() => {
    Speech?.stop();
    // A recognizer that never ends can't leave the box on "Listening…" (QA 1 on #390)
    grace = setTimeout(cancelVoice, END_GRACE_MS);
  }, MAX_LISTEN_MS);
  useVoice.setState({ status: 'listening', partial: '' });
  Speech.start(speechLocale());
}

/** Blur, unmount, background: stop at once and drop the session (nothing is appended). */
export function cancelVoice(): void {
  clearSession();
  if (useVoice.getState().status === 'listening') {
    Speech?.cancel();
    useVoice.setState({ status: 'idle', partial: '' });
  }
}

export const openAppSettings = () => void Linking.openSettings();

/** Tests: start over. */
export function resetVoice(): void {
  clearSession();
  checked = null;
  useVoice.setState({ status: 'checking', partial: '', message: null, blocked: false });
}
