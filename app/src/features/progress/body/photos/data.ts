/**
 * Progress photos on this phone (P10 PR B, design 2026-12-02-p10-body-tracking §4). Never uploaded,
 * synced, backed up or shown to Claude.
 *
 * - A photo (from the in-app camera or the system photo picker, both in the app's cache) is
 *   re-encoded to JPEG with no metadata, then moved by the module into its private folder under a
 *   random name (S4). The originals in the cache are deleted in `finally`, on every path (S1).
 * - Only the name, the day and the pose are stored, in the local `body_photos` table.
 * - Every account wipe deletes the files with the table (data/localTables.ts), and so does a
 *   sign-out (auth/client.ts signOut): [clearBodyPhotos].
 * - Never logged: no names, paths, dates or poses (S6).
 */
import { asc, desc, eq, inArray, notInArray } from 'drizzle-orm';
import { File, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';

import type { Db } from '@/data/db';
import BodyCamera from '../../../../../modules/nokaru-body-camera';
import { deletePhotoFiles } from './files';
import { bodyPhotos, type BodyPhotoRow, type BodyPose } from './schema';

export { bodyPhotoCount, clearBodyPhotos, photosOn, setPhotosOn } from './files';

/** The long edge a kept photo is resized to: enough to compare, small enough to hold dozens. */
export const BODY_PHOTO_MAX_SIDE = 1600;
export const BODY_PHOTO_QUALITY = 0.85;

/** Whether this build can keep progress photos (the native module is linked). */
export const photosSupported = () => BodyCamera != null;

/** The `file://` URI of a kept photo, from its name alone; null without the module. */
export function photoUri(file: string): string | null {
  if (!BodyCamera || !/^[0-9a-f]{32}\.jpg$/.test(file)) return null;
  return `${BodyCamera.photosUri()}/${file}`;
}

/**
 * Deletes a photo the camera, the picker or the re-encode left in the app's cache. Only files
 * under the cache folder; never logged (S6: not even the error, which can carry the path).
 */
function discardCached(uri: string | undefined): void {
  if (!uri) return;
  try {
    if (!uri.startsWith(Paths.cache.uri)) return;
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The capture folder is cleared with every wipe and sign-out.
  }
}

function resizeFor(width: number, height: number): ImageManipulator.Action[] {
  const long = Math.max(width, height);
  if (!(long > BODY_PHOTO_MAX_SIDE)) return [];
  return [{ resize: width >= height ? { width: BODY_PHOTO_MAX_SIDE } : { height: BODY_PHOTO_MAX_SIDE } }];
}

export interface TakenPhoto {
  /** In the app's cache: the camera's capture or the picker's copy. */
  uri: string;
  width?: number;
  height?: number;
}

/**
 * Keeps a photo: re-encoded (no metadata), moved into the private folder, one row. True when kept.
 * The given photo and the re-encode are deleted from the cache whatever happens.
 */
export async function savePhoto(db: Db, photo: TakenPhoto, localDate: string, pose: BodyPose): Promise<boolean> {
  const made: string[] = [];
  try {
    if (!BodyCamera) return false;
    const jpeg = { compress: BODY_PHOTO_QUALITY, format: ImageManipulator.SaveFormat.JPEG };
    let { uri: source, width = 0, height = 0 } = photo;
    // No size given (QA 1 on #475: camera photos were never resized): one pass to measure it upright
    if (!(width > 0 && height > 0)) {
      const measured = await ImageManipulator.manipulateAsync(source, [], jpeg);
      made.push(measured.uri);
      ({ uri: source, width, height } = measured);
    }
    const out = await ImageManipulator.manipulateAsync(source, resizeFor(width, height), jpeg);
    made.push(out.uri);
    const kept = await BodyCamera.keep(out.uri);
    if (!('name' in kept)) return false;
    db.insert(bodyPhotos).values({ localDate, pose, file: kept.name }).run();
    return true;
  } catch {
    return false;
  } finally {
    discardCached(photo.uri);
    for (const uri of made) discardCached(uri);
  }
}

/** Every photo, newest day first, then front, side, back. */
export function listPhotos(db: Db): BodyPhotoRow[] {
  return db.select().from(bodyPhotos).orderBy(desc(bodyPhotos.localDate), asc(bodyPhotos.id)).all();
}

/** The latest photo of a pose (the capture view's outline), if any. */
export function latestOfPose(db: Db, pose: BodyPose): BodyPhotoRow | undefined {
  return db.select().from(bodyPhotos).where(eq(bodyPhotos.pose, pose)).orderBy(desc(bodyPhotos.localDate), desc(bodyPhotos.id)).get();
}

export function deletePhoto(db: Db, id: number): void {
  const row = db.select().from(bodyPhotos).where(eq(bodyPhotos.id, id)).get();
  if (!row) return;
  try {
    BodyCamera?.remove(row.file);
  } catch {
    // The file goes with the next wipe or sweep.
  }
  db.delete(bodyPhotos).where(eq(bodyPhotos.id, id)).run();
}

/**
 * A sign-out (Settings, Sessions): the rows go with the files (Security on #475), so nothing about
 * the photos (day or pose) is left either. signOut() deletes the files; the other sign-out paths
 * drop the rows with reconcilePhotos the next time photos are counted or shown.
 */
export function forgetPhotoRows(db: Db | null): void {
  try {
    db?.delete(bodyPhotos).run();
  } catch {
    // reconcilePhotos drops them next time.
  }
}

/** Delete all: every file and every row. */
export function deleteAllPhotos(db: Db): void {
  deletePhotoFiles();
  db.delete(bodyPhotos).run();
}

/**
 * Keeps the table and the folder in step: a row whose file is gone (deleted at sign-out) is
 * dropped, and a file with no row (an interrupted save) is deleted. Run when the photos are shown.
 */
export function reconcilePhotos(db: Db): void {
  if (!BodyCamera) return;
  try {
    const names = BodyCamera.names();
    db.delete(bodyPhotos).where(names.length ? notInArray(bodyPhotos.file, names) : undefined).run();
    const known = new Set(db.select({ file: bodyPhotos.file }).from(bodyPhotos).where(names.length ? inArray(bodyPhotos.file, names) : undefined).all().map((r) => r.file));
    for (const n of names) if (!known.has(n)) BodyCamera.remove(n);
  } catch {
    // Tried again next time.
  }
}

/** Photos of one pose, oldest first (Compare). */
export function photosOfPose(db: Db, pose: BodyPose): BodyPhotoRow[] {
  return db.select().from(bodyPhotos).where(eq(bodyPhotos.pose, pose)).orderBy(asc(bodyPhotos.localDate), asc(bodyPhotos.id)).all();
}
