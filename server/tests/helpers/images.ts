import { deflateSync } from 'node:zlib';

import sharp from 'sharp';

/**
 * Image fixtures, generated in memory so no binary file (and no real photo) is committed.
 */

/** ASCII values written into the GPS and camera EXIF blocks, to find them in the output bytes. */
export const GPS_MARKER = Buffer.from('NOKARU-GPS-FIXTURE');
export const CAMERA_MARKER = Buffer.from('NokaruTestCam');

export const solidJpeg = (width: number, height: number): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: '#c8642d' } }).jpeg().toBuffer();

export const solidPng = (width: number, height: number): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: '#2d8cc8' } }).png().toBuffer();

/**
 * A 64 × 32 JPEG with camera EXIF, a GPS block (made-up coordinates) and orientation 6, as a phone
 * photo carries.
 */
export const jpegWithGps = (): Promise<Buffer> =>
  sharp({ create: { width: 64, height: 32, channels: 3, background: '#c33' } })
    .jpeg()
    .withExif({
      IFD0: { Make: CAMERA_MARKER.toString(), Model: 'Fixture 1' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '10/1 20/1 30/1',
        GPSLongitudeRef: 'W',
        GPSLongitude: '40/1 50/1 0/1',
        GPSMapDatum: GPS_MARKER.toString(),
      },
    })
    .withMetadata({ orientation: 6 })
    .toBuffer();

/** The first bytes of an HEIC file (ISO BMFF `ftyp` box, brand `heic`). */
export const heicBytes = (): Buffer =>
  Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.from('ftypheic'),
    Buffer.from([0x00, 0x00, 0x00, 0x00]),
    Buffer.from('mif1heic'),
    Buffer.alloc(64),
  ]);

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf: Buffer): number => {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const pngChunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

/** A tiny PNG whose header declares `width` × `height` pixels: a decompression bomb's shape. */
export const pngBombHeader = (width: number, height: number): Buffer => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(Buffer.alloc(64))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
};
