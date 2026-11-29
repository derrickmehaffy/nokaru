import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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
