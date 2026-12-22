/**
 * "Add from photos" after a barcode miss (docs/contracts/package-photos.md, #952): the nutrition
 * panel, and optionally the front of the pack, read by `POST /api/estimate/photo` with
 * `mode=package` into a draft My food. Nothing is saved here: the draft fills the My food form, the
 * user checks it (the fields the server names in `unclear` are marked), and Save makes the food with
 * the scanned barcode, so the next scan finds it (§3a). Offered only with app-config `packagePhoto`.
 *
 * Both photos go the label photo's way (labelPhoto.ts): picked or taken, re-encoded on the device as
 * JPEG with no metadata, and deleted once read. The 4 MB upload cap covers both together (§1), so
 * the front, which only needs the name, brand and size, is shrunk harder than the panel, and a 413
 * is tried once more with a smaller panel. The barcode is never sent with the photos (§5).
 */
import * as ImageManipulator from 'expo-image-manipulator';
import { NUTRIENT_KEYS, PackagePhotoRead } from '@nokaru/shared';
import { z } from 'zod';

import { ApiError, apiFetch } from '@/api/client';
import { bytesFromBase64, discardCachedPhoto, LABEL_PHOTO_MAX_SIDE, LABEL_PHOTO_QUALITY, LABEL_READ_TIMEOUT_MS, labelReadMessage } from '@/features/meal/labelPhoto';
import { errorKind } from '@/features/meal/logSafe';

import type { FoodDraft, NutrientKey } from '../draft';

/** The front only needs the name, brand and size: a smaller long edge and quality (§1's 4 MB is both together). */
export const FRONT_MAX_SIDE = 1024;
export const FRONT_QUALITY = 0.7;
/** The panel's fallback after a 413: smaller again, tried once. */
export const PANEL_RETRY_MAX_SIDE = 1200;
export const PANEL_RETRY_QUALITY = 0.6;

const resizeTo = (w: number, h: number, max: number): ImageManipulator.Action[] =>
  !(w > 0 && h > 0) || Math.max(w, h) <= max ? [] : [{ resize: w >= h ? { width: max } : { height: max } }];

const jpeg = async (uri: string, actions: ImageManipulator.Action[], compress: number): Promise<Uint8Array> => {
  let out: ImageManipulator.ImageResult | undefined;
  try {
    out = await ImageManipulator.manipulateAsync(uri, actions, { compress, format: ImageManipulator.SaveFormat.JPEG, base64: true });
    if (!out.base64) throw new Error('no image data');
    return bytesFromBase64(out.base64);
  } finally {
    discardCachedPhoto(out?.uri);
  }
};

export interface PreparedPackage {
  panel: Uint8Array;
  /** The panel again, smaller, for one retry after a 413. */
  panelSmaller: Uint8Array;
  front: Uint8Array | null;
}

type Photo = { uri: string; width: number; height: number };

/** Re-encodes both photos (no EXIF, JPEG) and deletes the picker's files, read or not. */
export async function preparePackagePhotos(panel: Photo, front: Photo | null): Promise<PreparedPackage> {
  try {
    return {
      panel: await jpeg(panel.uri, resizeTo(panel.width, panel.height, LABEL_PHOTO_MAX_SIDE), LABEL_PHOTO_QUALITY),
      panelSmaller: await jpeg(panel.uri, resizeTo(panel.width, panel.height, PANEL_RETRY_MAX_SIDE), PANEL_RETRY_QUALITY),
      front: front ? await jpeg(front.uri, resizeTo(front.width, front.height, FRONT_MAX_SIDE), FRONT_QUALITY) : null,
    };
  } finally {
    discardCachedPhoto(panel.uri);
    discardCachedPhoto(front?.uri);
  }
}

/** The My food form's fields a read can flag (the known `unclear` keys; the rest are ignored, §2). */
export type CheckField = 'name' | 'brand' | 'servingSize' | 'kcal' | 'protein' | NutrientKey;

/** What a read fills: the form's starting values, what to check, and a line about the read. */
export interface PackageDraft {
  draft: Partial<FoodDraft>;
  check: CheckField[];
  /** "6 × 40 g" and the model's notes, plain text, shown above the form. */
  note: string | null;
}

export type PackageReadResult = { ok: true; read: PackageDraft } | { ok: false; message: string };

export const NOT_A_PANEL = "That photo doesn't show a nutrition panel. Try again with the panel in view.";
export const TOO_LARGE = 'Photos too large. Try again a little further away.';

const Response = z.object({ data: PackagePhotoRead }).or(PackagePhotoRead);
type Package = Extract<z.infer<typeof PackagePhotoRead>, { kind: 'package' }>;

const num = (n: number | undefined) => (n == null || !Number.isFinite(n) ? '' : String(n));
const isNutrient = (k: string): k is NutrientKey => (NUTRIENT_KEYS as readonly string[]).includes(k);

/**
 * A package answer as the form's draft. Only known nutrient keys are taken, and only the known
 * `unclear` keys are marked (§2: a later server may add both). The barcode rides along unseen.
 */
export function packageDraftOf(p: Package, barcode: string): PackageDraft {
  const nutrients = { fatG: '', carbsG: '', sugarG: '', fibreG: '', sodiumMg: '' } as Record<NutrientKey, string>;
  for (const [k, v] of Object.entries(p.perServing.nutrients ?? {})) if (isNutrient(k)) nutrients[k] = num(v);
  const map: Record<string, CheckField> = { name: 'name', brand: 'brand', servingSize: 'servingSize', kcal: 'kcal', proteinG: 'protein' };
  const check = [...new Set(p.unclear.map((u) => map[u] ?? (isNutrient(u) ? u : null)).filter((c): c is CheckField => c !== null))];
  // A missing name is the user's to type, never invented (§2)
  if (p.name == null && !check.includes('name')) check.unshift('name');
  const note = [p.packageSize ? `Pack: ${p.packageSize}` : null, p.notes].filter(Boolean).join(' · ') || null;
  return {
    draft: {
      name: p.name ?? '',
      brand: p.brand ?? '',
      servingSize: p.servingSize,
      kcal: num(Math.round(p.perServing.kcal)),
      protein: num(Math.round(p.perServing.proteinG * 10) / 10),
      source: 'label',
      nutrients,
      barcode,
    },
    check,
    note,
  };
}

const formOf = (panel: Uint8Array, front: Uint8Array | null): FormData => {
  const form = new FormData();
  form.append('mode', 'package');
  // expo/fetch sends a part with name, type and bytes() as a file (labelPhoto.ts)
  form.append('image', { name: 'panel.jpg', type: 'image/jpeg', bytes: async () => panel } as unknown as Blob);
  if (front) form.append('front', { name: 'front.jpg', type: 'image/jpeg', bytes: async () => front } as unknown as Blob);
  return form;
};

const tooLarge = (e: unknown) => e instanceof ApiError && (e.status === 413 || e.code === 'image_too_large');

/** The read, with one retry at a smaller panel after a 413. Never throws; never sends the barcode. */
export async function readPackagePhotos(photos: PreparedPackage, barcode: string, signal?: AbortSignal): Promise<PackageReadResult> {
  const send = (panel: Uint8Array) => apiFetch('/api/estimate/photo', { method: 'POST', body: formOf(panel, photos.front), signal, timeoutMs: LABEL_READ_TIMEOUT_MS });
  try {
    let raw: unknown;
    try {
      raw = await send(photos.panel);
    } catch (e) {
      if (!tooLarge(e)) throw e;
      raw = await send(photos.panelSmaller);
    }
    const res = Response.safeParse(raw);
    if (!res.success) return { ok: false, message: labelReadMessage(null) };
    const est = 'data' in res.data ? res.data.data : res.data;
    if (est.kind !== 'package') return { ok: false, message: NOT_A_PANEL };
    return { ok: true, read: packageDraftOf(est, barcode) };
  } catch (e) {
    // The error only: never the photos, the barcode or what was read
    if (!(e instanceof ApiError) || e.kind === 'offline') console.warn('package photos: read failed', errorKind(e));
    if (tooLarge(e)) return { ok: false, message: TOO_LARGE };
    return { ok: false, message: labelReadMessage(e) };
  }
}
