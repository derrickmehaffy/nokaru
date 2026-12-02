/**
 * Local Expo module (Android only): reads a product barcode from a still photo, with ZXing core
 * (#384 P9). See BarcodeModule.kt for what it guarantees. Null where the native module isn't linked
 * (jest, iOS, web, an older dev client): the app then shows no Scan button.
 */
import { requireOptionalNativeModule } from 'expo';

export type BarcodeDecodeError = 'not_found' | 'not_allowed' | 'too_big' | 'not_image' | 'timeout' | 'failed' | 'unavailable';

export interface NokaruBarcodeModule {
  /** Reads the photo at `uri` (in the app's cache) and deletes it. Never rejects. */
  decode(uri: string): Promise<{ text: string } | { error: BarcodeDecodeError }>;
}

export default requireOptionalNativeModule<NokaruBarcodeModule>('NokaruBarcode');
