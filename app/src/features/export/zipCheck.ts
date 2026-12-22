/** The export zip's completeness check (export.md §1): a stream cut before its end record fails. */

const EOCD = [0x50, 0x4b, 0x05, 0x06];
/** The record is 22 bytes plus a comment of at most 65,535. */
const EOCD_MIN = 22;
const EOCD_SPAN = EOCD_MIN + 0xffff;

/**
 * Whether `bytes` ends with a zip's end-of-central-directory record, and the central directory it
 * points at lies inside the file: a stream cut before the end has neither.
 */
export function isCompleteZip(bytes: Uint8Array): boolean {
  return isCompleteZipParts(bytes.subarray(0, 2), bytes.subarray(Math.max(0, bytes.length - EOCD_SPAN)), bytes.length);
}

/** The bytes of a file's end that the check reads: the record plus its longest comment. */
export const ZIP_TAIL_BYTES = EOCD_SPAN;

/**
 * The same check from a file's first 2 bytes, its last `tail.length` bytes (up to ZIP_TAIL_BYTES),
 * and its size, so a streamed export is checked without reading it all.
 */
export function isCompleteZipParts(head: Uint8Array, tail: Uint8Array, total: number): boolean {
  if (total < EOCD_MIN || head.length < 2 || head[0] !== 0x50 || head[1] !== 0x4b || tail.length > total) return false;
  const at = total - tail.length; // the tail's first byte, in the file
  for (let j = tail.length - EOCD_MIN; j >= 0; j--) {
    if (tail[j] !== EOCD[0] || tail[j + 1] !== EOCD[1] || tail[j + 2] !== EOCD[2] || tail[j + 3] !== EOCD[3]) continue;
    const u32 = (o: number) => (tail[o] | (tail[o + 1] << 8) | (tail[o + 2] << 16)) + tail[o + 3] * 0x1000000;
    const comment = tail[j + 20] | (tail[j + 21] << 8);
    const size = u32(j + 12);
    const offset = u32(j + 16);
    const i = at + j;
    return i + EOCD_MIN + comment === total && offset + size <= i;
  }
  return false;
}
