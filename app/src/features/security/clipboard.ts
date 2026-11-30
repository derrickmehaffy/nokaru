import * as Clipboard from 'expo-clipboard';
import * as Crypto from 'expo-crypto';
import { AppState, type NativeEventSubscription } from 'react-native';

/** How long a copied secret may stay on the clipboard (SEC-060). */
export const CLIPBOARD_CLEAR_MS = 60_000;

const SENSITIVE = { android: { isSensitive: true }, ios: { localOnly: true } } as const;

/**
 * The one pending check: the SHA-256 of what was copied (never the text itself), and what waits
 * to run it. A newer copy replaces it: the clipboard only holds the newest copy anyway.
 */
type Pending = { hash: string; timer: ReturnType<typeof setTimeout> | null; sub: NativeEventSubscription | null };
let pending: Pending | null = null;

const sha256 = (text: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);

/**
 * Copies a secret (the setup key, the backup codes) marked sensitive: on Android 13+ the
 * clipboard preview and keyboards don't show it; on iOS it stays on this device.
 *
 * About a minute later the clipboard is emptied if it still holds exactly this copy; anything
 * the user copied since is left alone. The check lives here, not in a screen, so it runs after
 * the screen is gone. Android lets only the app in front read the clipboard: if the app is in the
 * background when the minute is up, the check runs when it comes back to the foreground.
 */
export async function copySensitive(text: string): Promise<boolean> {
  const ok = await Clipboard.setStringAsync(text, SENSITIVE);
  if (ok) {
    try {
      schedule(await sha256(text));
    } catch {
      // No hash, no check: the sensitive flag still keeps it out of previews
    }
  }
  return ok;
}

/** Drops the pending check, if any (also for tests). */
export function cancelClipboardClear(): void {
  if (!pending) return;
  if (pending.timer) clearTimeout(pending.timer);
  pending.sub?.remove();
  pending = null;
}

function schedule(hash: string): void {
  cancelClipboardClear();
  const entry: Pending = { hash, timer: null, sub: null };
  pending = entry;
  entry.timer = setTimeout(() => {
    entry.timer = null;
    due(entry);
  }, CLIPBOARD_CLEAR_MS);
}

function due(entry: Pending): void {
  if (pending !== entry) return;
  const state = AppState.currentState;
  if (state === 'background' || state === 'inactive') {
    // The clipboard can't be read from the background: check when the app is in front again
    entry.sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      entry.sub?.remove();
      entry.sub = null;
      void check(entry);
    });
    return;
  }
  void check(entry);
}

async function check(entry: Pending): Promise<void> {
  if (pending !== entry) return;
  pending = null;
  try {
    const now = await Clipboard.getStringAsync();
    if (now && (await sha256(now)) === entry.hash) await Clipboard.setStringAsync('');
  } catch {
    // Can't read or write it now: nothing more to do
  }
}
