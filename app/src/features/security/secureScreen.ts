/**
 * FLAG_SECURE while a secret is on screen (SEC-060), through the local module
 * modules/nokaru-flag-secure. Blocks screenshots, screen recording and the recents preview.
 *
 * Holds are reference-counted: the flag goes on with the first hold and off only when the last
 * one is released, so two secure steps never clear each other's flag. A no-op wherever the
 * native module isn't linked (iOS, web, an older dev client), and every call fails soft.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { AppState, type NativeEventSubscription } from 'react-native';

import FlagSecure from '../../../modules/nokaru-flag-secure';

const holds = new Set<symbol>();
/**
 * While any hold is taken, coming back to the foreground applies the flag again: a recreated
 * activity (a font or density change while a secret is shown) has a fresh window without it.
 * The module also re-applies natively on activity resume (PM ruling on #182).
 */
let appStateSub: NativeEventSubscription | null = null;

function apply(on: boolean): void {
  try {
    FlagSecure?.setSecure(on);
  } catch {
    // Never crash over a screenshot block.
  }
}

/** Takes a hold on FLAG_SECURE. The returned release is idempotent. */
export function holdSecureScreen(): () => void {
  const hold = Symbol('secure-screen');
  holds.add(hold);
  if (holds.size === 1) {
    apply(true);
    appStateSub ??= AppState.addEventListener('change', (state) => {
      if (state === 'active' && holds.size > 0) apply(true);
    });
  }
  return () => {
    if (!holds.delete(hold)) return;
    if (holds.size === 0) {
      apply(false);
      appStateSub?.remove();
      appStateSub = null;
    }
  };
}

/** True while any hold is taken. */
export function isScreenSecure(): boolean {
  return holds.size > 0;
}

/**
 * Holds FLAG_SECURE while `active` and the screen is in focus; released on blur, on unmount, or
 * when `active` turns false.
 */
export function useSecureScreen(active: boolean): void {
  useFocusEffect(
    useCallback(() => {
      if (!active) return undefined;
      return holdSecureScreen();
    }, [active]),
  );
}
