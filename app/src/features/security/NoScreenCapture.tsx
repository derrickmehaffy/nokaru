import { useFocusEffect } from 'expo-router';
import * as ScreenCapture from 'expo-screen-capture';
import { useCallback } from 'react';

/**
 * Blocks screenshots, screen recording and the recents preview (FLAG_SECURE on Android) while it
 * is mounted and its screen is in focus (SEC-060). Put it inside a step that shows a secret: the
 * two-step setup key and the backup codes, nowhere else. Capture is allowed again when the step
 * unmounts or the screen loses focus. Each place uses its own key, so one never re-allows
 * another's. Renders nothing.
 */
export function NoScreenCapture({ captureKey }: { captureKey: string }) {
  useFocusEffect(
    useCallback(() => {
      ScreenCapture.preventScreenCaptureAsync(captureKey).catch(() => undefined);
      return () => {
        ScreenCapture.allowScreenCaptureAsync(captureKey).catch(() => undefined);
      };
    }, [captureKey]),
  );
  return null;
}
