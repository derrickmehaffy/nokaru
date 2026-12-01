/**
 * Photos of meals queued while offline (camera contract: "Offline, or no preview"): the resized
 * JPEG waits in the app's private documents folder (never the cache, which the system may clear)
 * until its meal's create is sent as `POST /api/meal-entries/photo`, then it is deleted. One file
 * per meal, named by its clientId. A wipe (sign-out, server switch) deletes them all, and a sweep
 * deletes any whose meal is no longer queued.
 */
import { Directory, File, Paths } from 'expo-file-system';

const DIR_NAME = 'meal-photos';
const dir = () => new Directory(Paths.document, DIR_NAME);

/** Keeps the photo of a queued meal; returns its file URI. */
export function writeQueuedPhoto(clientId: string, jpeg: Uint8Array): string {
  const d = dir();
  d.create({ idempotent: true, intermediates: true });
  const file = new File(d, `${clientId}.jpg`);
  file.write(jpeg);
  return file.uri;
}

/** Only files in the queue folder are ever read or deleted, whatever a payload says. */
const isQueued = (uri: string) => uri.startsWith(dir().uri) && uri.endsWith('.jpg');

/** The bytes of a queued photo, or null when it is missing (deleted, or never written). */
export function readQueuedPhoto(uri: string): Uint8Array | null {
  if (!isQueued(uri)) return null;
  try {
    const file = new File(uri);
    return file.exists ? file.bytesSync() : null;
  } catch (e) {
    console.warn('photo queue: could not read a photo', e instanceof Error ? e.message : e);
    return null;
  }
}

export function deleteQueuedPhoto(uri: string | null | undefined): void {
  if (!uri || !isQueued(uri)) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (e) {
    console.warn('photo queue: could not delete a photo', e instanceof Error ? e.message : e);
  }
}

/** Deletes every queued photo whose clientId isn't in `keep` (its meal was sent, or dropped). */
export function sweepQueuedPhotos(keep: ReadonlySet<string>): void {
  try {
    const d = dir();
    if (!d.exists) return;
    for (const entry of d.list()) {
      if (!(entry instanceof File)) continue;
      const clientId = entry.name.replace(/\.jpg$/, '');
      if (!keep.has(clientId)) entry.delete();
    }
  } catch (e) {
    console.warn('photo queue: could not sweep', e instanceof Error ? e.message : e);
  }
}

/** Deletes every queued photo (a wipe of the account's local data). */
export function clearQueuedPhotos(): void {
  sweepQueuedPhotos(new Set());
}
