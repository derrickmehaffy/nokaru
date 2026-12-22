/**
 * Adding the phone-only part to the export zip (#1028), with bounded memory: everything is read and
 * written in CHUNK-sized pieces through file handles, never the whole zip at once.
 *
 * - `mergeInto`: a **new** file holding the server zip's entries (its local-entry region, copied as
 *   it is), then the phone-only entries, then one central directory (the server's entries' records,
 *   copied, plus the new ones) and a new end record. The downloaded export is never changed, so a
 *   failure part way leaves it whole to share as it is.
 * - `writeZip`: a standalone zip of the phone-only entries (the sibling file, when the server zip
 *   can't take more: ZIP64, or near the 4 GB / 65,535-entry limits).
 *
 * Entries are **stored** (method 0): photos don't compress and the rest is small. Each entry's CRC-32
 * and size go in its local header (no data descriptor: some readers refuse one on a stored entry),
 * so a file entry is read twice, once for its CRC and once to copy it.
 */
import { crc32Update, CRC_START, crcFinal } from './crc32';

export const CHUNK = 256 * 1024;

/** What the merge reads and writes through (expo-file-system's FileHandle has this shape). */
export interface Handle {
  offset: number | null;
  size: number | null;
  readBytes(length: number): Promise<Uint8Array>;
  writeBytes(bytes: Uint8Array): Promise<void>;
  close(): void;
}

/** One phone-only entry: its bytes, or a file read in chunks (a photo). */
export type Entry = { name: string; bytes: Uint8Array } | { name: string; open: () => Handle; size: number };

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const UTF8 = 0x0800;
/** Under the format's limits with room to spare: beyond either, the sibling file instead (PM). */
export const MAX_ENTRIES = 65_000;
export const MAX_BYTES = 3_500_000_000;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16)) + b[o + 3]! * 0x1000000;
const put16 = (b: Uint8Array, o: number, v: number) => {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
};
const put32 = (b: Uint8Array, o: number, v: number) => {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
  b[o + 2] = (v >>> 16) & 0xff;
  b[o + 3] = (v >>> 24) & 0xff;
};
const utf8 = (s: string) => new TextEncoder().encode(s);

/** A safe entry name (the server's rule, zip.ts isSafeEntryName): fixed parts of [A-Za-z0-9._-]. */
export const isSafeEntryName = (name: string) => /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(name) && !name.split('/').some((p) => p === '..' || p === '.');

export type ZipEnd = { cdOffset: number; cdSize: number; entries: number; total: number };

/**
 * The end record of a zip `total` bytes long whose last bytes are `tail`: where its central directory
 * is and how many entries it has. 'zip64' for a ZIP64 zip (a locator, or a field at its maximum),
 * null when it isn't a whole zip.
 */
export function readEnd(tail: Uint8Array, total: number): ZipEnd | 'zip64' | null {
  const at = total - tail.length;
  for (let j = tail.length - 22; j >= 0; j--) {
    if (u32(tail, j) !== END) continue;
    const comment = u16(tail, j + 20);
    if (at + j + 22 + comment !== total) continue;
    const entries = u16(tail, j + 10);
    const cdSize = u32(tail, j + 12);
    const cdOffset = u32(tail, j + 16);
    if (j >= 20 && u32(tail, j - 20) === ZIP64_LOCATOR) return 'zip64';
    if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return 'zip64';
    if (u16(tail, j + 4) !== 0 || u16(tail, j + 6) !== 0 || u16(tail, j + 8) !== entries) return null;
    if (cdOffset + cdSize !== at + j) return null;
    return { cdOffset, cdSize, entries, total };
  }
  return null;
}

/** Whether the server zip can take `count` more entries of `bytes` more bytes (else: the sibling). */
export const roomFor = (end: ZipEnd, count: number, bytes: number) => end.entries + count <= MAX_ENTRIES && end.total + bytes <= MAX_BYTES;

/** About how many bytes the entries add (headers, directory and data), for `roomFor`. */
export function entriesBytes(entries: readonly Entry[]): number {
  return entries.reduce((s, e) => s + 30 + 46 + 2 * utf8(e.name).length + ('bytes' in e ? e.bytes.length : e.size), 0) + 22;
}

async function copyRange(from: Handle, to: Handle, start: number, length: number): Promise<void> {
  from.offset = start;
  let left = length;
  while (left > 0) {
    const part = await from.readBytes(Math.min(CHUNK, left));
    if (part.length === 0) throw new Error('zip: short read');
    await to.writeBytes(part);
    left -= part.length;
  }
}

/** One stored entry written at `out`'s offset; returns its central directory record. */
async function writeEntry(out: Handle, e: Entry, offset: number): Promise<Uint8Array> {
  if (!isSafeEntryName(e.name)) throw new Error('zip: unsafe entry name');
  const name = utf8(e.name);
  let crc = CRC_START;
  let size = 0;
  let src: Handle | null = null;
  try {
    if ('bytes' in e) {
      crc = crc32Update(crc, e.bytes);
      size = e.bytes.length;
    } else {
      src = e.open();
      src.offset = 0;
      for (;;) {
        const part = await src.readBytes(CHUNK);
        if (part.length === 0) break;
        crc = crc32Update(crc, part);
        size += part.length;
      }
    }
    crc = crcFinal(crc);
    const local = new Uint8Array(30 + name.length);
    put32(local, 0, LOCAL);
    put16(local, 4, 20);
    put16(local, 6, UTF8);
    put16(local, 8, 0); // stored
    put16(local, 10, 0);
    put16(local, 12, 0x21); // 1980-01-01: no clock in the zip, as the server's dates are its own
    put32(local, 14, crc);
    put32(local, 18, size);
    put32(local, 22, size);
    put16(local, 26, name.length);
    put16(local, 28, 0);
    local.set(name, 30);
    await out.writeBytes(local);
    if ('bytes' in e) await out.writeBytes(e.bytes);
    else await copyRange(src!, out, 0, size);
    const central = new Uint8Array(46 + name.length);
    put32(central, 0, CENTRAL);
    put16(central, 4, 20);
    put16(central, 6, 20);
    put16(central, 8, UTF8);
    put16(central, 10, 0);
    put16(central, 12, 0);
    put16(central, 14, 0x21);
    put32(central, 16, crc);
    put32(central, 20, size);
    put32(central, 24, size);
    put16(central, 28, name.length);
    put32(central, 42, offset);
    central.set(name, 46);
    return central;
  } finally {
    src?.close();
  }
}

function endRecord(entries: number, cdSize: number, cdOffset: number): Uint8Array {
  const end = new Uint8Array(22);
  put32(end, 0, END);
  put16(end, 8, entries);
  put16(end, 10, entries);
  put32(end, 12, cdSize);
  put32(end, 16, cdOffset);
  return end;
}

/** Writes `entries` as stored entries from `out`'s current offset (`start`); returns their records. */
async function writeEntries(out: Handle, entries: readonly Entry[], start: number): Promise<{ centrals: Uint8Array[]; end: number }> {
  const centrals: Uint8Array[] = [];
  let at = start;
  for (const e of entries) {
    const c = await writeEntry(out, e, at);
    centrals.push(c);
    at += 30 + (c.length - 46) + u32(c, 20);
  }
  return { centrals, end: at };
}

/**
 * A new zip at `out`: the server zip's entries from `server` (whose end is `end`), then `entries`, then
 * one central directory and end record. `out` must be empty.
 */
export async function mergeInto(server: Handle, end: ZipEnd, entries: readonly Entry[], out: Handle): Promise<void> {
  out.offset = 0;
  await copyRange(server, out, 0, end.cdOffset);
  const { centrals, end: dataEnd } = await writeEntries(out, entries, end.cdOffset);
  // The server's central directory, copied: its records' offsets are unchanged, the region is too
  await copyRange(server, out, end.cdOffset, end.cdSize);
  let added = 0;
  for (const c of centrals) {
    await out.writeBytes(c);
    added += c.length;
  }
  await out.writeBytes(endRecord(end.entries + entries.length, end.cdSize + added, dataEnd));
}

/** A standalone zip of `entries` at `out` (the sibling file). `out` must be empty. */
export async function writeZip(entries: readonly Entry[], out: Handle): Promise<void> {
  out.offset = 0;
  const { centrals, end: dataEnd } = await writeEntries(out, entries, 0);
  let size = 0;
  for (const c of centrals) {
    await out.writeBytes(c);
    size += c.length;
  }
  await out.writeBytes(endRecord(entries.length, size, dataEnd));
}
