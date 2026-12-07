/**
 * "Use the label numbers" from a photo (docs/contracts/photo.md): the label is photographed or
 * picked, resized on the device, and read by `POST /api/estimate/photo` with `mode=label`. That
 * call stores nothing; its numbers only fill the sheet, and the owner saves them with "Use these
 * numbers" (the existing label PUT). One read counts toward the day's estimates.
 */
import { File, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Nutrients, PhotoEstimate } from '@nokaru/shared';
import { z } from 'zod';

import { ApiError, apiFetch } from '@/api/client';
import { errorKind } from '@/features/meal/logSafe';

/** The longest side sent (the model's own limit; the server caps uploads at 4 MB). */
export const LABEL_PHOTO_MAX_SIDE = 1568;
export const LABEL_PHOTO_QUALITY = 0.8;
/** A read waits on the model: longer than the usual request timeout. */
export const LABEL_READ_TIMEOUT_MS = 60_000;

export type LabelPhotoSource = 'camera' | 'library';

export type PickedPhoto =
  | { ok: true; uri: string; width: number; height: number }
  | { ok: false; reason: 'cancelled' | 'denied' | 'failed' };

/**
 * Takes or picks one photo. The camera asks for its permission here, on first use only; the
 * library is Android's photo picker, which needs none (READ_MEDIA_IMAGES stays blocked).
 */
export async function pickLabelPhoto(source: LabelPhotoSource): Promise<PickedPhoto> {
  try {
    if (source === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return { ok: false, reason: 'denied' };
    }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, exif: false, allowsEditing: false };
    const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    const asset = result.canceled ? undefined : result.assets?.[0];
    if (!asset) return { ok: false, reason: 'cancelled' };
    return { ok: true, uri: asset.uri, width: asset.width, height: asset.height };
  } catch (e) {
    console.warn('label photo: could not take or pick a photo', errorKind(e));
    return { ok: false, reason: 'failed' };
  }
}

/** The resize that keeps the longest side at most LABEL_PHOTO_MAX_SIDE (none when smaller). */
export function resizeFor(width: number, height: number): ImageManipulator.Action[] {
  if (!(width > 0 && height > 0) || Math.max(width, height) <= LABEL_PHOTO_MAX_SIDE) return [];
  return [{ resize: width >= height ? { width: LABEL_PHOTO_MAX_SIDE } : { height: LABEL_PHOTO_MAX_SIDE } }];
}

/** The JPEG's bytes from base64 (Hermes has atob). */
export function bytesFromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Deletes a label photo the picker or the resize left in the app's cache (security, #277): the
 * photo is gone once it is read. Only files under the cache directory, never anything else.
 */
export function discardCachedPhoto(uri: string | undefined): void {
  if (!uri) return;
  try {
    if (!uri.startsWith(Paths.cache.uri)) return;
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (e) {
    console.warn('label photo: could not delete a cached photo', errorKind(e));
  }
}

/**
 * Re-encoded as JPEG every time: HEIC and PNG become JPEG, and no EXIF (location) is kept. Returns
 * the JPEG's bytes: the app's fetch (expo/fetch) sends a file part from bytes, not from a uri.
 * Both photo files (the picker's and the resize's) are deleted here, read or not: the read only
 * needs the bytes.
 */
export async function prepareLabelPhoto(photo: { uri: string; width: number; height: number }): Promise<Uint8Array> {
  let out: ImageManipulator.ImageResult | undefined;
  try {
    out = await ImageManipulator.manipulateAsync(photo.uri, resizeFor(photo.width, photo.height), {
      compress: LABEL_PHOTO_QUALITY,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
    if (!out.base64) throw new Error('no image data');
    return bytesFromBase64(out.base64);
  } finally {
    discardCachedPhoto(photo.uri);
    discardCachedPhoto(out?.uri);
  }
}

/**
 * The read. A label may also carry `nutrients` per serving, transcribed from the label (my-foods.md
 * §5), when the server sends them; malformed ones are ignored, never a failed read.
 */
const LabelReadResponse = z.object({
  data: z.intersection(PhotoEstimate, z.object({ nutrients: Nutrients.optional().catch(undefined) })),
});

export interface LabelRead {
  servingSize: string;
  kcalPerServing: number;
  proteinPerServing: number;
  /** The model wasn't sure: the sheet asks for a check. */
  low: boolean;
  /** Per serving, only those the label prints and the server read (none yet from today's server). */
  nutrients?: Nutrients;
}

export type LabelReadResult = { ok: true; read: LabelRead } | { ok: false; message: string };

/** What the sheet says when a read fails. The owner can always type the numbers instead. */
export function labelReadMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.kind === 'offline') return "Couldn't reach the server · try again or type the numbers";
    if (e.code === 'daily_limit') return "Today's estimates are used up · type the numbers instead";
    if (e.code === 'budget') return 'Photo reading is paused this month · type the numbers instead';
    // The user's own monthly cap (server #287): "try again" wouldn't help until next month
    if (e.code === 'user_budget') return "You've used this month's AI estimates · type the label's numbers instead";
    if (e.status === 413 || e.status === 415 || e.code?.startsWith('image_')) return "Couldn't use that photo · try another";
    if (e.code === 'in_flight') return 'Still reading the last photo · try again in a moment';
  }
  return "Couldn't read the label · try again or type the numbers";
}

export const NOT_A_LABEL = "Couldn't find a nutrition label in that photo · try again or type the numbers";

/** Sends the prepared JPEG for a label read. Never throws. */
export async function readLabelPhoto(jpeg: Uint8Array, signal?: AbortSignal): Promise<LabelReadResult> {
  const form = new FormData();
  form.append('mode', 'label');
  // expo/fetch (the global fetch) sends a part with name, type and bytes() as a file; React
  // Native's { uri } parts are refused by it ("Unsupported FormDataPart implementation")
  form.append('image', { name: 'label.jpg', type: 'image/jpeg', bytes: async () => jpeg } as unknown as Blob);
  try {
    const raw = await apiFetch('/api/estimate/photo', { method: 'POST', body: form, signal, timeoutMs: LABEL_READ_TIMEOUT_MS });
    // Checked here (not by apiFetch's schema) so an answer we can't read is the same plain failure
    const res = LabelReadResponse.safeParse(raw);
    if (!res.success) return { ok: false, message: labelReadMessage(null) };
    const est = res.data.data;
    if (est.kind !== 'label') return { ok: false, message: NOT_A_LABEL };
    return {
      ok: true,
      read: {
        servingSize: est.servingSize,
        kcalPerServing: est.kcalPerServing,
        proteinPerServing: est.proteinPerServing,
        low: est.confidence === 'low',
        ...(est.nutrients && Object.keys(est.nutrients).length > 0 ? { nutrients: est.nutrients } : {}),
      },
    };
  } catch (e) {
    // The error only: never the photo or what was read
    if (!(e instanceof ApiError) || e.kind === 'offline') console.warn('label photo: read failed', errorKind(e));
    return { ok: false, message: labelReadMessage(e) };
  }
}
