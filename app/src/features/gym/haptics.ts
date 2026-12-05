/**
 * The gym's one haptic: a light confirm pulse when a working set is ticked by tap (GymDayScreen's
 * toggleSet). The only file that imports expo-haptics (eslint.config.js, hapticsLint.test.ts).
 *
 * Android only, through View.performHapticFeedback (performAndroidHapticsAsync), which follows the
 * system's touch-feedback setting; never impactAsync or notificationAsync, which go through the
 * Vibrator and ignore it. CONFIRM ("a user interaction completed") from Android 11 (API 30), where
 * it was added; CONTEXT_CLICK, the lightest click the older versions have, from 26 to 29 (CONFIRM
 * throws there). Nothing off Android, nothing with "Vibrate when you tick a set" off, and it never
 * throws: a missing or failing haptic only loses the pulse.
 */
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import { tickVibrateOn } from './tickVibrate';

/** Android 11 (R), where HapticFeedbackConstants.CONFIRM was added. */
const CONFIRM_API = 30;

export function tickHapticType(version: unknown = Platform.Version): Haptics.AndroidHaptics {
  return typeof version === 'number' && version >= CONFIRM_API ? Haptics.AndroidHaptics.Confirm : Haptics.AndroidHaptics.Context_Click;
}

/** One light pulse for a working set ticked by tap. Fire and forget. */
export function setTickHaptic(): void {
  if (Platform.OS !== 'android' || !tickVibrateOn()) return;
  try {
    Haptics.performAndroidHapticsAsync(tickHapticType()).catch(() => undefined);
  } catch {
    // No native module (an old build), or it threw at once: no pulse, nothing else changes.
  }
}
