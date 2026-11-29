import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Core } from '@strapi/strapi';

type File = { filepath?: string };
type Ctx = { path: string; request: { files?: Record<string, File | File[]> } };

/** Where the body parser (formidable, no `uploadDir` set) writes upload temp files. */
const UPLOAD_DIR = path.resolve(tmpdir());

/** Whether `file` is a temp file in the upload directory: the only files this deletes. */
export const isUploadTempFile = (file: string, dir = UPLOAD_DIR): boolean => {
  const resolved = path.resolve(file);
  return path.dirname(resolved) === dir || resolved.startsWith(dir + path.sep);
};

/**
 * Global middleware, right after the body parser: every multipart file the parser wrote to a temp
 * file for a Content API request (`/api/…`) is deleted when the request ends, whether or not a
 * controller read it. An unauthenticated or refused photo request leaves nothing on disk. (The
 * photo controller deletes its file as soon as it is read; this is the backstop.) Only files inside
 * the upload temp directory are ever deleted. Admin routes, whose uploads the upload plugin
 * handles, are left alone.
 */
export default (_config: unknown, _ctx: { strapi: Core.Strapi }) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    try {
      await next();
    } finally {
      if (ctx.path.startsWith('/api/') && ctx.request.files) {
        const files = Object.values(ctx.request.files).flat();
        await Promise.all(
          files.map((f) => (f?.filepath && isUploadTempFile(f.filepath) ? unlink(f.filepath).catch(() => undefined) : undefined)),
        );
      }
    }
  };
};
