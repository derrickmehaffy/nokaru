/**
 * #1028: the phone-only part joins the export zip. The server zip here is made by the server's real
 * writer (server/src/lib/export/zip.ts, PM), then read back entry by entry with a small reader that
 * checks each CRC-32 and size against the bytes, as an unzip tool would. Synthetic content only.
 */
import { crc32 as nodeCrc32, inflateRawSync } from 'node:zlib';

import { ZipWriter } from '../../../../../../server/src/lib/export/zip';
import { crc32 } from '../crc32';
import { CHUNK, entriesBytes, isSafeEntryName, MAX_ENTRIES, mergeInto, readEnd, roomFor, writeZip, type Entry, type Handle } from '../zipWrite';

/** A growable in-memory file behind the same handle shape as expo-file-system's. */
class MemHandle implements Handle {
  bytes: Uint8Array;
  offset: number | null = 0;
  reads: number[] = [];
  constructor(initial: Uint8Array = new Uint8Array()) {
    this.bytes = initial;
  }
  get size() {
    return this.bytes.length;
  }
  async readBytes(n: number) {
    this.reads.push(n);
    const at = this.offset ?? 0;
    const out = this.bytes.slice(at, at + n);
    this.offset = at + out.length;
    return out;
  }
  async writeBytes(b: Uint8Array) {
    const at = this.offset ?? 0;
    if (at + b.length > this.bytes.length) {
      const grown = new Uint8Array(at + b.length);
      grown.set(this.bytes);
      this.bytes = grown;
    }
    this.bytes.set(b, at);
    this.offset = at + b.length;
  }
  close() {}
}

async function serverZip(files: Record<string, string | Buffer>): Promise<Uint8Array> {
  const parts: Buffer[] = [];
  const zip = new ZipWriter((c) => void parts.push(Buffer.from(c)), new Date('2026-03-10T12:00:00Z'));
  for (const [name, data] of Object.entries(files)) await zip.add(name, data);
  await zip.finish();
  return new Uint8Array(Buffer.concat(parts));
}

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16)) + b[o + 3]! * 0x1000000;

/** Every entry, read through the central directory and its local header, CRC and size checked. */
function unzip(z: Uint8Array): Map<string, Uint8Array> {
  const endAt = z.length - 22;
  expect(u32(z, endAt)).toBe(0x06054b50);
  const count = u16(z, endAt + 10);
  const cdSize = u32(z, endAt + 12);
  const cdOffset = u32(z, endAt + 16);
  expect(cdOffset + cdSize).toBe(endAt);
  const out = new Map<string, Uint8Array>();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    expect(u32(z, p)).toBe(0x02014b50);
    const method = u16(z, p + 10);
    const crc = u32(z, p + 16);
    const compressed = u32(z, p + 20);
    const size = u32(z, p + 24);
    const nameLen = u16(z, p + 28);
    const extra = u16(z, p + 30);
    const comment = u16(z, p + 32);
    const local = u32(z, p + 42);
    const name = new TextDecoder().decode(z.subarray(p + 46, p + 46 + nameLen));
    expect(u32(z, local)).toBe(0x04034b50);
    expect(new TextDecoder().decode(z.subarray(local + 30, local + 30 + u16(z, local + 26)))).toBe(name);
    const dataAt = local + 30 + u16(z, local + 26) + u16(z, local + 28);
    const raw = z.subarray(dataAt, dataAt + compressed);
    const data = method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw;
    expect(method === 0 || method === 8).toBe(true);
    expect(data.length).toBe(size);
    expect(nodeCrc32(data) >>> 0).toBe(crc);
    out.set(name, data);
    p += 46 + nameLen + extra + comment;
  }
  expect(p).toBe(cdOffset + cdSize);
  return out;
}

const enc = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

describe('crc32', () => {
  it('matches Node’s zlib on text and binary', () => {
    for (const b of [enc(''), enc('hello'), new Uint8Array(Array.from({ length: 70_000 }, (_, i) => (i * 31) % 256))]) expect(crc32(b)).toBe(nodeCrc32(b) >>> 0);
  });
});

describe('merging into a zip made by the server’s writer', () => {
  it('keeps every server entry exactly and adds the phone-only ones, a photo copied in chunks', async () => {
    const server = await serverZip({ 'manifest.json': '{"exportVersion":1}', 'csv/meals.csv': 'date,kcal\n2026-03-09,500\n', 'json/meals.json': '[{"kcal":500}]' });
    const before = unzip(server);
    const photo = new Uint8Array(CHUNK * 2 + 123).map((_, i) => (i * 7) % 256);
    const photoHandle = new MemHandle(photo);
    const entries: Entry[] = [
      { name: 'phone-only/README.txt', bytes: enc('kept only on this phone') },
      { name: 'phone-only/settings.json', bytes: enc('{"water.settings":{"goalMl":2000}}') },
      { name: 'phone-only/progress-photos/2026-03-01-front-1.jpg', open: () => photoHandle, size: photo.length },
    ];
    const src = new MemHandle(server);
    const end = readEnd(server.subarray(Math.max(0, server.length - 65_557)), server.length);
    expect(end).not.toBe('zip64');
    expect(end).not.toBeNull();
    const out = new MemHandle();
    await mergeInto(src, end as Exclude<typeof end, 'zip64' | null>, entries, out);
    const after = unzip(out.bytes);
    expect([...after.keys()]).toEqual([...before.keys(), ...entries.map((e) => e.name)]);
    for (const [name, data] of before) expect(after.get(name)).toEqual(data);
    expect(text(after.get('phone-only/README.txt'))).toBe('kept only on this phone');
    expect(after.get('phone-only/progress-photos/2026-03-01-front-1.jpg')).toEqual(photo);
    // Bounded memory: no read larger than one chunk, from the server zip or the photo
    expect(Math.max(...src.reads, ...photoHandle.reads)).toBeLessThanOrEqual(CHUNK);
    // The server zip itself is untouched
    expect(src.bytes).toEqual(server);
  });

  it('a standalone phone-only zip (the sibling) reads back whole', async () => {
    const out = new MemHandle();
    await writeZip([{ name: 'phone-only/README.txt', bytes: enc('hi') }, { name: 'phone-only/settings.json', bytes: enc('{}') }], out);
    expect([...unzip(out.bytes).keys()]).toEqual(['phone-only/README.txt', 'phone-only/settings.json']);
  });
});

describe('when to use the sibling file instead (PM)', () => {
  const endOf = (z: Uint8Array) => readEnd(z.subarray(Math.max(0, z.length - 65_557)), z.length);

  it('a ZIP64 zip, by its locator or a field at its maximum', async () => {
    const z = await serverZip({ 'a.txt': 'x' });
    const endAt = z.length - 22;
    const maxed = z.slice();
    maxed[endAt + 10] = 0xff;
    maxed[endAt + 11] = 0xff;
    maxed[endAt + 8] = 0xff;
    maxed[endAt + 9] = 0xff;
    expect(endOf(maxed)).toBe('zip64');
    // A locator right before the end record
    const locator = new Uint8Array(20);
    locator.set([0x50, 0x4b, 0x06, 0x07]);
    const withLocator = new Uint8Array([...z.subarray(0, endAt), ...locator, ...z.subarray(endAt)]);
    // The end record's offset no longer matches once the locator sits between: still read as ZIP64 first
    expect(endOf(withLocator)).toBe('zip64');
  });

  it('near the 65,535-entry or 4 GB limits there is no room', async () => {
    const z = await serverZip({ 'a.txt': 'x' });
    const end = endOf(z) as Exclude<ReturnType<typeof endOf>, 'zip64' | null>;
    expect(roomFor(end, 10, 1000)).toBe(true);
    expect(roomFor({ ...end, entries: MAX_ENTRIES - 5 }, 10, 1000)).toBe(false);
    expect(roomFor({ ...end, total: 3_499_999_000 }, 1, 2000)).toBe(false);
    expect(entriesBytes([{ name: 'a', bytes: enc('xyz') }])).toBe(30 + 46 + 2 + 3 + 22);
  });

  it('a cut or foreign file is no zip at all', async () => {
    const z = await serverZip({ 'a.txt': 'x' });
    expect(endOf(z.subarray(0, z.length - 3))).toBeNull();
    expect(endOf(enc('{"error":{}}'))).toBeNull();
  });
});

describe('entry names', () => {
  it('only fixed, safe paths: no "..", no absolute path', () => {
    expect(isSafeEntryName('phone-only/progress-photos/2026-03-01-front-1.jpg')).toBe(true);
    expect(isSafeEntryName('../x')).toBe(false);
    expect(isSafeEntryName('/x')).toBe(false);
    expect(isSafeEntryName('a/./b')).toBe(false);
  });
});
