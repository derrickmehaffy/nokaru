/**
 * Scanning a barcode (#384 P9): a still photo from the app's own picker, decoded on the phone by
 * modules/nokaru-barcode (ZXing core: no camera of its own, no network, no Google component). The
 * photo is deleted whatever happens (the module's `finally`, and here again); only a valid GTIN's
 * digits ever leave this function.
 */
import { Platform } from 'react-native';

import Barcode from '../../../../modules/nokaru-barcode';
import { discardCachedPhoto, pickLabelPhoto, type LabelPhotoSource } from '@/features/meal/labelPhoto';

import { isValidGtin } from './gtin';
import { errorKind } from '@/features/meal/logSafe';

export type ScanResult =
  | { ok: true; code: string }
  /** `none`: no product barcode could be read. `denied`: no camera permission. */
  | { ok: false; reason: 'cancelled' | 'denied' | 'none' | 'failed' };

/** The decoded text, as security requires: 8–14 digits, nothing else, with a valid check digit. */
export const productCode = (text: string): string | null => (/^\d{8,14}$/.test(text) && isValidGtin(text) ? text : null);

/** Whether this build can scan (the native module is linked: Android). */
export const canScan = (): boolean => Platform.OS === 'android' && Barcode != null;

export async function scanBarcode(source: LabelPhotoSource): Promise<ScanResult> {
  if (!Barcode) return { ok: false, reason: 'failed' };
  const picked = await pickLabelPhoto(source);
  if (!picked.ok) return { ok: false, reason: picked.reason };
  try {
    const r = await Barcode.decode(picked.uri);
    if ('error' in r) {
      // The error code only: never the photo or any text
      if (r.error !== 'not_found') console.warn('barcode: could not read the photo', r.error);
      return { ok: false, reason: r.error === 'not_found' ? 'none' : 'failed' };
    }
    const code = productCode(r.text);
    return code ? { ok: true, code } : { ok: false, reason: 'none' };
  } catch (e) {
    console.warn('barcode: decode failed', errorKind(e));
    return { ok: false, reason: 'failed' };
  } finally {
    discardCachedPhoto(picked.uri);
  }
}
