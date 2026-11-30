import { useSecureScreen } from './secureScreen';

/**
 * Blocks screenshots, screen recording and the recents preview (FLAG_SECURE on Android) while it
 * is mounted and its screen is in focus (SEC-060). Put it inside a step that shows a secret: the
 * two-step setup key and the backup codes, nowhere else. Capture is allowed again when the step
 * unmounts or the screen loses focus. Holds are reference-counted (secureScreen.ts), so one step
 * never re-allows another's. Renders nothing.
 */
export function NoScreenCapture() {
  useSecureScreen(true);
  return null;
}
