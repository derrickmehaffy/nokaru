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

/** A clientId as the app makes them (a v4 UUID): the only names a queued photo can have. */
const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The queued photo of a meal, derived from its clientId alone: a path from a payload is never
 * trusted (security on #312), so nothing outside `meal-photos/<clientId>.jpg` is read or deleted.
 */
const photoOf = (clientId: string): File | null => (CLIENT_ID.test(clientId) ? new File(dir(), `${clientId}.jpg`) : null);

/** Keeps the photo of a queued meal; returns its file URI (a marker on the op, never read back). */
export function writeQueuedPhoto(clientId: string, jpeg: Uint8Array): string {
  const file = photoOf(clientId);
  if (!file) throw new Error('not a clientId');
  dir().create({ idempotent: true, intermediates: true });
  file.write(jpeg);
  return file.uri;
}

/** The bytes of a meal's queued photo, or null when it is missing (deleted, or never written). */
export function readQueuedPhoto(clientId: string): Uint8Array | null {
  const file = photoOf(clientId);
  if (!file) return null;
  try {
    return file.exists ? file.bytesSync() : null;
  } catch (e) {
    console.warn('photo queue: could not read a photo', e instanceof Error ? e.message : e);
    return null;
  }
}

export function deleteQueuedPhoto(clientId: string): void {
  const file = photoOf(clientId);
  if (!file) return;
  try {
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
