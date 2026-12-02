/**
 * The quick-log widget's per-install token: 32 random bytes (expo-crypto, the platform's secure
 * random), as 64 lowercase hex characters, in app-private storage (the kv store, never backed up:
 * allowBackup is false). It proves a deep link came from the widget's own receiver (links.ts).
 *
 * Not tied to the account: it's rotated on every sign-out, account delete and server switch
 * (auth/state.ts clearLocalSession, auth/accountDeviceState.ts), so a tap rendered for one session
 * is never trusted in the next.
 */
import * as Crypto from 'expo-crypto';
import Storage from 'expo-sqlite/kv-store';

export const WIDGET_TOKEN_KEY = 'widget.token';
export const WIDGET_TOKEN_BYTES = 32;
export const WIDGET_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/** A fresh token, or null if the platform's secure random isn't available (never Math.random). */
export function newWidgetToken(): string | null {
  try {
    const bytes = Crypto.getRandomBytes(WIDGET_TOKEN_BYTES);
    if (!(bytes instanceof Uint8Array) || bytes.length !== WIDGET_TOKEN_BYTES) return null;
    const hex = toHex(bytes);
    return WIDGET_TOKEN_PATTERN.test(hex) ? hex : null;
  } catch {
    return null;
  }
}

/** The stored token, or null when there is none (or it's malformed). Reads only. */
export function readWidgetToken(): string | null {
  try {
    const value = Storage.getItemSync(WIDGET_TOKEN_KEY);
    return value && WIDGET_TOKEN_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** The stored token, creating one first if there's none. Null if it can't be made or stored. */
export function ensureWidgetToken(): string | null {
  const existing = readWidgetToken();
  if (existing) return existing;
  return rotateWidgetToken();
}

/**
 * Replaces the token with a fresh one (old widget taps stop being trusted). If no new token can be
 * made or stored, the old one is removed anyway: no token means nothing is trusted.
 */
export function rotateWidgetToken(): string | null {
  const next = newWidgetToken();
  try {
    if (next) {
      Storage.setItemSync(WIDGET_TOKEN_KEY, next);
      return next;
    }
  } catch {
    // fall through: remove it
  }
  try {
    Storage.removeItemSync(WIDGET_TOKEN_KEY);
  } catch {
    // nothing stored
  }
  return null;
}
