import { readFile, stat, unlink } from 'node:fs/promises';

import sharp from 'sharp';

/**
 * The photo pipeline: the one place an uploaded image is read, checked and re-encoded.
 *
 * - Only JPEG and PNG are accepted, by their magic bytes, and the declared Content-Type must
 *   agree. HEIC is refused: the app converts it on the device, and sharp's prebuilt libvips
 *   decodes HEIF only as AVIF.
 * - Size and pixel limits are checked before decoding (a decompression-bomb guard).
 * - Every image that leaves here has been re-encoded as JPEG with no metadata, so EXIF, GPS,
 *   XMP, IPTC and ICC never reach the model or the database.
 * - Nothing is written to disk. The upload's temp file is deleted as soon as it is read.
 */

/** Largest upload accepted, in bytes. A device-resized 1568 px JPEG is usually under 1 MB. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** Largest decoded image accepted, in pixels (24 MP covers any phone camera's default). */
export const MAX_INPUT_PIXELS = 24_000_000;
/** Long edge of the image sent to the model (Claude's recommended maximum). */
export const MAX_LONG_EDGE = 1568;
/** Long edge of the meal thumbnail kept for the owner. */
export const THUMB_LONG_EDGE = 512;

const NORMALIZED_QUALITY = 82;
const THUMB_QUALITY = 75;

export type ImageErrorCode =
  | 'image_missing'
  | 'image_too_many'
  | 'image_too_large'
  | 'image_too_many_pixels'
  | 'image_unsupported_type'
  | 'image_invalid';

const STATUS: Record<ImageErrorCode, 400 | 413 | 415> = {
  image_missing: 400,
  image_too_many: 400,
  image_too_large: 413,
  image_too_many_pixels: 413,
  image_unsupported_type: 415,
  image_invalid: 400,
};

/** A refused image. `status` is the HTTP status and `code` the error code the contract names. */
export class ImageError extends Error {
  readonly status: 400 | 413 | 415;

  constructor(
    readonly code: ImageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ImageError';
    this.status = STATUS[code];
  }
}

export type SniffedType = 'jpeg' | 'png' | 'heic';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif']);

/** The image type from the file's first bytes, or null when it is not one this module knows. */
export function sniffType(buf: Buffer): SniffedType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_MAGIC)) return 'png';
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp' && HEIF_BRANDS.has(buf.toString('ascii', 8, 12))) {
    return 'heic';
  }
  return null;
}

const DECLARED: Record<string, 'jpeg' | 'png'> = {
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/pjpeg': 'jpeg',
  'image/png': 'png',
};

/** Checks the bytes and the declared type agree on JPEG or PNG; throws a 415 otherwise. */
function acceptedType(buf: Buffer, declaredMime: string | null | undefined): 'jpeg' | 'png' {
  const sniffed = sniffType(buf);
  if (sniffed === 'heic') {
    throw new ImageError('image_unsupported_type', 'HEIC is not accepted: send JPEG');
  }
  if (sniffed === null) throw new ImageError('image_unsupported_type', 'Not a JPEG or PNG image');
  const declared = declaredMime ? DECLARED[declaredMime.split(';')[0].trim().toLowerCase()] : undefined;
  if (declared !== sniffed) {
    throw new ImageError('image_unsupported_type', 'The Content-Type does not match the image data');
  }
  return sniffed;
}

const isPixelLimitError = (err: unknown): boolean =>
  err instanceof Error && /pixel limit/i.test(err.message);

/** sharp with the bomb guard on: it refuses anything over the pixel limit before decoding it. */
const guarded = (buf: Buffer) => sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });

export interface EncodedImage {
  buffer: Buffer;
  mime: 'image/jpeg';
  width: number;
  height: number;
}

/**
 * Checks an uploaded image and re-encodes it for the model: orientation applied, long edge at most
 * {@link MAX_LONG_EDGE} (never upscaled), JPEG with no metadata.
 */
export async function normalize(buf: Buffer, declaredMime: string | null | undefined): Promise<EncodedImage> {
  if (buf.length > MAX_IMAGE_BYTES) throw new ImageError('image_too_large', 'The image is over 4 MB');
  acceptedType(buf, declaredMime);

  // Header only: dimensions are known before any pixel is decoded.
  let width: number | undefined;
  let height: number | undefined;
  try {
    ({ width, height } = await guarded(buf).metadata());
  } catch (err) {
    if (isPixelLimitError(err)) throw new ImageError('image_too_many_pixels', 'The image has too many pixels');
    throw new ImageError('image_invalid', 'The image could not be read');
  }
  if (!width || !height) throw new ImageError('image_invalid', 'The image has no dimensions');
  if (width * height > MAX_INPUT_PIXELS) {
    throw new ImageError('image_too_many_pixels', 'The image has too many pixels');
  }

  return encode(buf, MAX_LONG_EDGE, NORMALIZED_QUALITY);
}

export interface Thumbnail extends EncodedImage {
  bytes: number;
}

/** The owner's meal thumbnail: long edge at most {@link THUMB_LONG_EDGE}, JPEG, no metadata. */
export async function thumbnail(buf: Buffer): Promise<Thumbnail> {
  const out = await encode(buf, THUMB_LONG_EDGE, THUMB_QUALITY);
  return { ...out, bytes: out.buffer.length };
}

async function encode(buf: Buffer, longEdge: number, quality: number): Promise<EncodedImage> {
  try {
    // sharp writes no metadata unless withMetadata()/keepMetadata() is called: none is kept here.
    const { data, info } = await guarded(buf)
      .rotate()
      .resize({ width: longEdge, height: longEdge, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { buffer: data, mime: 'image/jpeg', width: info.width, height: info.height };
  } catch (err) {
    if (isPixelLimitError(err)) throw new ImageError('image_too_many_pixels', 'The image has too many pixels');
    throw new ImageError('image_invalid', 'The image could not be read');
  }
}

/** What the multipart parser (formidable) hands over for one file field. */
export interface UploadedFile {
  filepath: string;
  mimetype?: string | null;
  size?: number;
}

const removeQuietly = async (path: string) => {
  await unlink(path).catch(() => undefined);
};

/**
 * Reads one uploaded file into memory and deletes its temp file, on success and on every error.
 * The size is checked on disk before reading, so an oversized file is never loaded.
 */
export async function readUpload(
  file: UploadedFile | UploadedFile[] | undefined | null,
): Promise<{ buffer: Buffer; mimetype: string | null }> {
  if (Array.isArray(file)) {
    if (file.length === 1) return readUpload(file[0]);
    await Promise.all(file.map((f) => removeQuietly(f.filepath)));
    throw new ImageError(file.length ? 'image_too_many' : 'image_missing', 'Send exactly one image');
  }
  if (!file?.filepath) throw new ImageError('image_missing', 'No image was sent');

  try {
    if ((file.size ?? 0) > MAX_IMAGE_BYTES) throw new ImageError('image_too_large', 'The image is over 4 MB');
    let onDisk: number;
    try {
      onDisk = (await stat(file.filepath)).size;
    } catch {
      throw new ImageError('image_missing', 'The uploaded image could not be read');
    }
    if (onDisk > MAX_IMAGE_BYTES) throw new ImageError('image_too_large', 'The image is over 4 MB');
    const buffer = await readFile(file.filepath);
    return { buffer, mimetype: file.mimetype ?? null };
  } finally {
    await removeQuietly(file.filepath);
  }
}
