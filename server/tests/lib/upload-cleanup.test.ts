import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import uploadCleanup from '../../src/middlewares/upload-cleanup';

describe('upload-cleanup', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nokaru-cleanup-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const temp = async (name: string) => {
    const filepath = join(dir, name);
    await writeFile(filepath, 'x');
    return { filepath };
  };
  const run = (ctx: object, next: () => Promise<void>) => uploadCleanup(undefined, { strapi: {} as never })(ctx as never, next);

  it('deletes the temp files of an /api request that was refused (next threw)', async () => {
    const a = await temp('a');
    const b = await temp('b');
    await expect(run({ path: '/api/estimate/photo', request: { files: { image: a, more: [b] } } }, async () => {
      throw new Error('403');
    })).rejects.toThrow('403');
    expect(existsSync(a.filepath)).toBe(false);
    expect(existsSync(b.filepath)).toBe(false);
  });

  it('deletes them after a successful request too, and ignores files already gone', async () => {
    const a = await temp('a');
    await run({ path: '/api/meal-entries/photo', request: { files: { image: a, gone: { filepath: join(dir, 'nope') } } } }, async () => undefined);
    expect(existsSync(a.filepath)).toBe(false);
  });

  it('leaves admin uploads alone (the upload plugin handles them)', async () => {
    const a = await temp('a');
    await run({ path: '/upload', request: { files: { files: a } } }, async () => undefined);
    expect(existsSync(a.filepath)).toBe(true);
  });
});

describe('only files in the upload temp directory are deleted (QA nit)', () => {
  it('isUploadTempFile: inside the temp dir yes; outside, or escaping with ../, no', async () => {
    const { isUploadTempFile } = await import('../../src/middlewares/upload-cleanup');
    expect(isUploadTempFile(join(tmpdir(), 'upload_abc'))).toBe(true);
    expect(isUploadTempFile(join(tmpdir(), 'nested', 'upload_abc'))).toBe(true);
    expect(isUploadTempFile('/etc/passwd')).toBe(false);
    expect(isUploadTempFile(join(tmpdir(), '..', 'etc', 'passwd'))).toBe(false);
    expect(isUploadTempFile(`${tmpdir()}-evil/upload_abc`)).toBe(false);
  });

  it('a file outside the temp directory is left alone', async () => {
    const run = (ctx: object, next: () => Promise<void>) => uploadCleanup(undefined, { strapi: {} as never })(ctx as never, next);
    // A fresh directory outside the temp dir (the home directory when the checkout is itself under
    // the temp dir), never a predictable name, removed afterwards
    const base = await mkdtemp(join(__dirname.startsWith(tmpdir()) ? homedir() : __dirname, 'nokaru-test-'));
    const outside = join(base, 'outside.tmp');
    await writeFile(outside, 'x');
    try {
      await run({ path: '/api/estimate/photo', request: { files: { image: { filepath: outside } } } }, async () => undefined);
      expect(existsSync(outside)).toBe(true);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
