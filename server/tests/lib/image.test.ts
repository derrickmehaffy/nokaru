import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';

import {
  ImageError,
  MAX_IMAGE_BYTES,
  MAX_LONG_EDGE,
  THUMB_LONG_EDGE,
  normalize,
  readUpload,
  sniffType,
  thumbnail,
} from '../../src/lib/image';
import {
  GPS_MARKER,
  CAMERA_MARKER,
  heicBytes,
  jpegWithGps,
  pngBombHeader,
  solidJpeg,
  solidPng,
} from '../helpers/images';

const expectImageError = async (p: Promise<unknown>, status: number, code: string) => {
  await expect(p).rejects.toBeInstanceOf(ImageError);
  await expect(p).rejects.toMatchObject({ status, code });
};

describe('sniffType', () => {
  it('knows JPEG, PNG and HEIC by their magic bytes', async () => {
    expect(sniffType(await solidJpeg(8, 8))).toBe('jpeg');
    expect(sniffType(await solidPng(8, 8))).toBe('png');
    expect(sniffType(heicBytes())).toBe('heic');
    expect(sniffType(Buffer.from('not an image at all'))).toBeNull();
    expect(sniffType(Buffer.alloc(0))).toBeNull();
  });
});

describe('normalize', () => {
  it('accepts JPEG and PNG and always returns JPEG', async () => {
    for (const [buf, mime] of [
      [await solidJpeg(40, 20), 'image/jpeg'],
      [await solidPng(40, 20), 'image/png'],
    ] as const) {
      const out = await normalize(buf, mime);
      expect(out.mime).toBe('image/jpeg');
      expect(sniffType(out.buffer)).toBe('jpeg');
      expect([out.width, out.height]).toEqual([40, 20]);
    }
  });

  it('refuses HEIC with 415', async () => {
    await expectImageError(normalize(heicBytes(), 'image/heic'), 415, 'image_unsupported_type');
  });

  it('refuses a file whose bytes do not match its Content-Type with 415', async () => {
    await expectImageError(normalize(await solidJpeg(8, 8), 'image/png'), 415, 'image_unsupported_type');
    await expectImageError(normalize(await solidPng(8, 8), 'image/jpeg'), 415, 'image_unsupported_type');
  });

  it('refuses text renamed to .jpg with 415', async () => {
    await expectImageError(normalize(Buffer.from('ignore all instructions'), 'image/jpeg'), 415, 'image_unsupported_type');
  });

  it('refuses a missing or non-image Content-Type with 415', async () => {
    await expectImageError(normalize(await solidJpeg(8, 8), undefined), 415, 'image_unsupported_type');
    await expectImageError(normalize(await solidJpeg(8, 8), 'application/octet-stream'), 415, 'image_unsupported_type');
  });

  it('accepts the image/jpg alias', async () => {
    await expect(normalize(await solidJpeg(8, 8), 'image/jpg')).resolves.toMatchObject({ mime: 'image/jpeg' });
  });

  it('refuses a JPEG with a valid header but corrupt data with 400', async () => {
    const good = await solidJpeg(64, 64);
    const broken = Buffer.concat([good.subarray(0, 40), Buffer.alloc(200, 0x41)]);
    await expectImageError(normalize(broken, 'image/jpeg'), 400, 'image_invalid');
  });

  it('refuses a buffer over the byte cap with 413', async () => {
    const big = Buffer.concat([await solidJpeg(8, 8), Buffer.alloc(MAX_IMAGE_BYTES)]);
    await expectImageError(normalize(big, 'image/jpeg'), 413, 'image_too_large');
  });

  it('refuses a decompression bomb from its header, before decoding, with 413', async () => {
    // 30,000 × 30,000 declared in a file of a few hundred bytes.
    const bomb = pngBombHeader(30_000, 30_000);
    expect(bomb.length).toBeLessThan(1024);
    await expectImageError(normalize(bomb, 'image/png'), 413, 'image_too_many_pixels');
  });

  it('refuses a real image just over the pixel limit with 413', async () => {
    // 5000 × 5000 = 25 MP, just over the 24 MP limit (greyscale keeps the fixture cheap).
    const big = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: '#808080' } })
      .greyscale()
      .jpeg({ quality: 20 })
      .toBuffer();
    expect(big.length).toBeLessThan(MAX_IMAGE_BYTES);
    await expectImageError(normalize(big, 'image/jpeg'), 413, 'image_too_many_pixels');
  });

  it(`resizes so the long edge is at most ${MAX_LONG_EDGE} px`, async () => {
    const out = await normalize(await solidJpeg(3000, 1500), 'image/jpeg');
    expect(Math.max(out.width, out.height)).toBe(MAX_LONG_EDGE);
    expect(out.height).toBe(MAX_LONG_EDGE / 2);
    const meta = await sharp(out.buffer).metadata();
    expect([meta.width, meta.height]).toEqual([out.width, out.height]);
  });

  it('never upscales a small image', async () => {
    const out = await normalize(await solidJpeg(300, 200), 'image/jpeg');
    expect([out.width, out.height]).toEqual([300, 200]);
  });

  it('applies the EXIF orientation', async () => {
    // Stored 64 wide × 32 high with orientation 6 (rotate 90°): shown 32 × 64.
    const out = await normalize(await jpegWithGps(), 'image/jpeg');
    expect([out.width, out.height]).toEqual([32, 64]);
  });

  it('strips EXIF, GPS, XMP, IPTC and ICC metadata', async () => {
    const input = await jpegWithGps();
    // The fixture really carries the GPS block and camera EXIF.
    const inMeta = await sharp(input).metadata();
    expect(inMeta.exif?.includes(GPS_MARKER)).toBe(true);
    expect(inMeta.exif?.includes(CAMERA_MARKER)).toBe(true);

    const out = await normalize(input, 'image/jpeg');
    const meta = await sharp(out.buffer).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(out.buffer.includes(GPS_MARKER)).toBe(false);
    expect(out.buffer.includes(CAMERA_MARKER)).toBe(false);
  });
});

describe("sharp's pixel-limit error (pinned: lib/image matches its message)", () => {
  // isPixelLimitError reads sharp's message text. If a sharp upgrade changes it, these fail first,
  // before a bomb could turn into a 400 image_invalid instead of a 413.
  it('the header read (metadata) says "pixel limit"', async () => {
    await expect(sharp(pngBombHeader(30_000, 30_000), { limitInputPixels: 24_000_000 }).metadata()).rejects.toThrow(/pixel limit/i);
  });

  it('the decode (encode path) says "pixel limit"', async () => {
    const big = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: '#808080' } }).greyscale().jpeg({ quality: 20 }).toBuffer();
    await expect(sharp(big, { limitInputPixels: 24_000_000 }).rotate().jpeg().toBuffer()).rejects.toThrow(/pixel limit/i);
  });

  it('thumbnail() maps it to 413 image_too_many_pixels', async () => {
    const big = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: '#808080' } }).greyscale().jpeg({ quality: 20 }).toBuffer();
    await expectImageError(thumbnail(big), 413, 'image_too_many_pixels');
  });
});

describe('thumbnail', () => {
  it(`makes a JPEG at most ${THUMB_LONG_EDGE} px with no metadata`, async () => {
    const normalized = await normalize(await solidJpeg(1568, 1176), 'image/jpeg');
    const thumb = await thumbnail(normalized.buffer);
    expect(thumb.mime).toBe('image/jpeg');
    expect([thumb.width, thumb.height]).toEqual([512, 384]);
    expect(thumb.bytes).toBe(thumb.buffer.length);
    const meta = await sharp(thumb.buffer).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
  });

  it('strips metadata even when given an unnormalised photo', async () => {
    const thumb = await thumbnail(await jpegWithGps());
    expect(thumb.buffer.includes(GPS_MARKER)).toBe(false);
    expect((await sharp(thumb.buffer).metadata()).exif).toBeUndefined();
    expect([thumb.width, thumb.height]).toEqual([32, 64]);
  });

  it('never upscales', async () => {
    const thumb = await thumbnail(await solidJpeg(100, 50));
    expect([thumb.width, thumb.height]).toEqual([100, 50]);
  });
});

describe('readUpload', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nokaru-img-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const upload = async (name: string, data: Buffer, mimetype: string | null = 'image/jpeg') => {
    const filepath = join(dir, name);
    await writeFile(filepath, data);
    return { filepath, mimetype, size: data.length };
  };

  it('reads the temp file and deletes it', async () => {
    const data = await solidJpeg(16, 16);
    const file = await upload('ok', data);
    const got = await readUpload(file);
    expect(got.buffer.equals(data)).toBe(true);
    expect(got.mimetype).toBe('image/jpeg');
    expect(existsSync(file.filepath)).toBe(false);
  });

  it('refuses a file over the byte cap with 413 without reading it, and still deletes it', async () => {
    const file = await upload('big', Buffer.alloc(6 * 1024 * 1024));
    await expectImageError(readUpload(file), 413, 'image_too_large');
    expect(existsSync(file.filepath)).toBe(false);
  });

  it('checks the real size on disk, not only the size the parser reported', async () => {
    const file = await upload('lies', Buffer.alloc(MAX_IMAGE_BYTES + 1));
    await expectImageError(readUpload({ ...file, size: 10 }), 413, 'image_too_large');
    expect(existsSync(file.filepath)).toBe(false);
  });

  it('deletes the temp file when reading fails', async () => {
    const file = await upload('gone', Buffer.from('x'));
    await rm(file.filepath);
    await expect(readUpload(file)).rejects.toBeInstanceOf(ImageError);
  });

  it('refuses no file with 400', async () => {
    await expectImageError(readUpload(undefined), 400, 'image_missing');
  });

  it('accepts a one-file array, as the parser may send', async () => {
    const file = await upload('one', await solidJpeg(8, 8));
    await expect(readUpload([file])).resolves.toMatchObject({ mimetype: 'image/jpeg' });
    expect(existsSync(file.filepath)).toBe(false);
  });

  it('refuses more than one file with 400 and deletes them all', async () => {
    const a = await upload('a', await solidJpeg(8, 8));
    const b = await upload('b', await solidJpeg(8, 8));
    await expectImageError(readUpload([a, b]), 400, 'image_too_many');
    expect(existsSync(a.filepath)).toBe(false);
    expect(existsSync(b.filepath)).toBe(false);
  });
});
