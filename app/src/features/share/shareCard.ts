/**
 * Sharing a card as an image (review-share-sleep-media.md §2; Security's build notes on #573 and the
 * share-card audit):
 * - only from the user's tap on Share; never prompted;
 * - captures a dedicated card component (never a live or FLAG_SECURE screen) to a PNG temp file:
 *   never base64 or a data URI, which would sit in memory or logs;
 * - moves the file at once into the cache's `share/` folder, the only folder the file provider
 *   serves (plugins/withSharePaths.js), and hands it to Android's share sheet with a read-only grant
 *   (expo-sharing);
 * - deletes it when the sheet closes, cancel included; `sweepShareDir` at start catches a crash;
 * - logs neither the file path nor anything on the card, and sends nothing to Nokaru's server.
 */
import type { RefObject } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';

/** The cache subfolder; must match SHARE_SUBDIR in plugins/withSharePaths.js. */
export const SHARE_DIR = 'share';
const shareDir = () => new Directory(Paths.cache, SHARE_DIR);
/** The share folder, for other files handed to the share sheet (the data export, #953). */
export const shareDirectory = shareDir;

/** What went wrong, for the user's note only: never the path or the error text. */
export type ShareResult = 'shared' | 'failed';

/** Deletes everything in the share folder (a crash mid-share can leave a card behind). */
export function sweepShareDir(): void {
  try {
    const d = shareDir();
    if (!d.exists) return;
    for (const entry of d.list()) entry.delete();
  } catch {
    // Nothing to report: the next sweep tries again
  }
}

/** Captures `card` and opens the share sheet; resolves once the sheet closes. */
export async function shareCard(card: RefObject<unknown>, dialogTitle: string): Promise<ShareResult> {
  let file: File | null = null;
  try {
    if (!card.current) return 'failed';
    const uri = await captureRef(card as Parameters<typeof captureRef>[0], { format: 'png', result: 'tmpfile' });
    const captured = new File(uri);
    const dir = shareDir();
    dir.create({ idempotent: true, intermediates: true });
    // view-shot writes to the internal or the app's external cache: move it into share/ at once
    captured.moveSync(dir);
    file = captured;
    await shareAsync(file.uri, { mimeType: 'image/png', dialogTitle });
    return 'shared';
  } catch (e) {
    console.warn('share: the card could not be shared', e instanceof Error ? e.name : 'error');
    return 'failed';
  } finally {
    try {
      if (file?.exists) file.delete();
    } catch {
      // The start-up sweep deletes it
    }
  }
}
