import { unlink } from 'node:fs/promises';

import type { Core } from '@strapi/strapi';

type File = { filepath?: string };
type Ctx = { path: string; request: { files?: Record<string, File | File[]> } };

/**
 * Global middleware, right after the body parser: every multipart file the parser wrote to a temp
 * file for a Content API request (`/api/…`) is deleted when the request ends, whether or not a
 * controller read it. An unauthenticated or refused photo request leaves nothing on disk. (The
 * photo controller deletes its file as soon as it is read; this is the backstop.) Admin routes,
 * whose uploads the upload plugin handles, are left alone.
 */
export default (_config: unknown, _ctx: { strapi: Core.Strapi }) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    try {
      await next();
    } finally {
      if (ctx.path.startsWith('/api/') && ctx.request.files) {
        const files = Object.values(ctx.request.files).flat();
        await Promise.all(files.map((f) => (f?.filepath ? unlink(f.filepath).catch(() => undefined) : undefined)));
      }
    }
  };
};
