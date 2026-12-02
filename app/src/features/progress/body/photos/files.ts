/**
 * The progress-photo files and the on/off switch (P10 PR B, S5), for the wipe and sign-out paths:
 * no database, no image code. See data.ts for the rest.
 */
import Storage from 'expo-sqlite/kv-store';

import BodyCamera from '../../../../../modules/nokaru-body-camera';

/** Progress photos are off until the user turns them on (Progress › Body › Progress photos). */
export const PHOTOS_ON_KEY = 'body.photosOn';
export const photosOn = () => Storage.getItemSync(PHOTOS_ON_KEY) === '1';
export function setPhotosOn(on: boolean): void {
  if (on) Storage.setItemSync(PHOTOS_ON_KEY, '1');
  else Storage.removeItemSync(PHOTOS_ON_KEY);
}

/** How many progress photos are on this phone (the sign-out warning). */
export function bodyPhotoCount(): number {
  try {
    return BodyCamera?.names().length ?? 0;
  } catch {
    return 0;
  }
}

/** Deletes every progress photo file (and any capture left in the cache). Never throws. */
export function deletePhotoFiles(): void {
  try {
    BodyCamera?.clear();
  } catch {
    // Retried with the next wipe.
  }
}

/**
 * Sign-out and every account wipe: the photos are deleted and the feature is off again, so the
 * next person on this phone starts from the opt-in.
 */
export function clearBodyPhotos(): void {
  deletePhotoFiles();
  try {
    setPhotosOn(false);
  } catch {
    // The kv store is cleared with the account anyway.
  }
}

/**
 * Set when photos were removed by a sign-out the app couldn't ask about (a 401, a reset password),
 * so the sign-in screen can say so once. Cleared on the next sign-in.
 */
export const PHOTOS_REMOVED_KEY = 'body.photosRemoved';

/**
 * A 401 or a reset password (PM ruling on #475, from Security): a 401 can't tell an expired session
 * from one ended on another device or by the server (the lost-phone case), and a reset password ends
 * every session, so both delete the photos. The sign-in screen then says they were removed.
 */
export function clearBodyPhotosForced(): void {
  const had = bodyPhotoCount() > 0;
  clearBodyPhotos();
  if (!had) return;
  try {
    Storage.setItemSync(PHOTOS_REMOVED_KEY, '1');
  } catch {
    // Only the notice is lost.
  }
}

export const photosRemovedNotice = () => Storage.getItemSync(PHOTOS_REMOVED_KEY) === '1';
export function clearPhotosRemovedNotice(): void {
  try {
    Storage.removeItemSync(PHOTOS_REMOVED_KEY);
  } catch {
    // Shown once more at worst.
  }
}
