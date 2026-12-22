import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * A small zip writer for the export (docs/contracts/export.md §1), on Node's zlib: deflate-raw
 * entries with their CRC-32 and sizes in the local header (no data descriptors, no ZIP64: the export
 * is capped at 100 MB). Each entry is written as soon as it's added, so the zip streams; `finish`
 * writes the central directory and the end record. A stream cut before `finish` has no central
 * directory, so a reader rejects it (export.md §1: the app treats that as a failed export).
 *
 * Entry names are the caller's: the export passes only fixed names and documentIds (§1).
 */

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const VERSION = 20;
const UTF8 = 0x0800;
const DEFLATE = 8;

/** An MS-DOS time and date (the zip's own), from a JS date (UTC). */
function dosTime(at: Date): { time: number; date: number } {
  const year = Math.max(1980, at.getUTCFullYear());
  return {
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | Math.floor(at.getUTCSeconds() / 2),
    date: ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
  };
}

type Written = { name: Buffer; crc: number; compressed: number; size: number; offset: number };

/** A safe entry name: fixed path parts of [A-Za-z0-9._-], joined by '/' (no '..', no absolute path). */
export const isSafeEntryName = (name: string) => /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(name) && !name.split('/').some((p) => p === '..' || p === '.');

export class ZipWriter {
  private readonly entries: Written[] = [];
  private offset = 0;
  private readonly when: { time: number; date: number };
  private finished = false;

  /** `write` sends bytes on (to the response); it may return a promise to apply back-pressure. */
  constructor(
    private readonly write: (chunk: Buffer) => void | Promise<void>,
    at: Date = new Date()
  ) {
    this.when = dosTime(at);
  }

  /** Bytes written so far (the uncompressed total is the caller's to count). */
  get bytesWritten(): number {
    return this.offset;
  }

  async add(name: string, data: Buffer | string): Promise<void> {
    if (this.finished) throw new Error('zip: already finished');
    if (!isSafeEntryName(name)) throw new Error('zip: unsafe entry name');
    const raw = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    const body = deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(raw) >>> 0;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL, 0);
    header.writeUInt16LE(VERSION, 4);
    header.writeUInt16LE(UTF8, 6);
    header.writeUInt16LE(DEFLATE, 8);
    header.writeUInt16LE(this.when.time, 10);
    header.writeUInt16LE(this.when.date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(raw.length, 22);
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28);
    this.entries.push({ name: nameBuf, crc, compressed: body.length, size: raw.length, offset: this.offset });
    await this.write(Buffer.concat([header, nameBuf]));
    await this.write(body);
    this.offset += header.length + nameBuf.length + body.length;
  }

  /** The central directory and the end record: without them the zip is not a zip. */
  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    const start = this.offset;
    const parts: Buffer[] = [];
    for (const e of this.entries) {
      const c = Buffer.alloc(46);
      c.writeUInt32LE(CENTRAL, 0);
      c.writeUInt16LE(VERSION, 4);
      c.writeUInt16LE(VERSION, 6);
      c.writeUInt16LE(UTF8, 8);
      c.writeUInt16LE(DEFLATE, 10);
      c.writeUInt16LE(this.when.time, 12);
      c.writeUInt16LE(this.when.date, 14);
      c.writeUInt32LE(e.crc, 16);
      c.writeUInt32LE(e.compressed, 20);
      c.writeUInt32LE(e.size, 24);
      c.writeUInt16LE(e.name.length, 28);
      // extra, comment, disk start, internal and external attributes: all 0
      c.writeUInt32LE(e.offset, 42);
      parts.push(c, e.name);
    }
    const dir = Buffer.concat(parts);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(END, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(dir.length, 12);
    end.writeUInt32LE(start, 16);
    await this.write(dir);
    await this.write(end);
    this.offset += dir.length + end.length;
  }
}

/**
 * Reads a whole zip back (for tests and the app-side check): its entries by name, inflated, with each
 * CRC checked. Throws when the end record or central directory is missing or wrong.
 */
export function readZip(zip: Buffer): Map<string, Buffer> {
  // The end record: the last 22 bytes (the export writes no comment)
  if (zip.length < 22 || zip.readUInt32LE(zip.length - 22) !== END) throw new Error('zip: no end record');
  const count = zip.readUInt16LE(zip.length - 22 + 10);
  const dirSize = zip.readUInt32LE(zip.length - 22 + 12);
  let at = zip.readUInt32LE(zip.length - 22 + 16);
  if (at + dirSize !== zip.length - 22) throw new Error('zip: bad central directory');
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== CENTRAL) throw new Error('zip: bad central entry');
    const crc = zip.readUInt32LE(at + 16);
    const compressed = zip.readUInt32LE(at + 20);
    const nameLen = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    const localName = zip.readUInt16LE(local + 26);
    const localExtra = zip.readUInt16LE(local + 28);
    const data = inflateRawSync(zip.subarray(local + 30 + localName + localExtra, local + 30 + localName + localExtra + compressed));
    if ((crc32(data) >>> 0) !== crc) throw new Error(`zip: bad CRC for ${name}`);
    out.set(name, data);
    at += 46 + nameLen;
  }
  return out;
}
