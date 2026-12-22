import { PassThrough } from 'node:stream';

import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import createError from 'http-errors';

import { EXPORT_MAX_BYTES, EXPORT_MAX_ROWS, ExportTooLarge, buildExport, countRows } from '../../../lib/export/build';
import { ZipWriter } from '../../../lib/export/zip';
import { withSharedLock } from '../../../lib/owner-lock';

const UID = 'api::data-export.data-export';
/** export.md §1: at most this many a day (UTC) per user. */
export const EXPORTS_PER_DAY = 3;
/** export.md §1: attempts of any outcome a day (UTC), so a failed export can be retried but not without end. */
export const EXPORT_ATTEMPTS_PER_DAY = 10;
/** A `running` row older than this is a crashed export, not one in progress. */
const RUNNING_STALE_MS = 15 * 60 * 1000;
/** An export still running after this is cut and marked failed (export.md §1: the worst case is under 120 s). */
export const EXPORT_DEADLINE_MS = 5 * 60 * 1000;

type Ctx = {
  method?: string;
  state: { user?: { id?: number; documentId?: string } };
  query: Record<string, unknown>;
  status: number;
  body: unknown;
  set(name: string, value: string): void;
  /** Koa's: appends to Vary, so the CORS middleware's `Origin` stays. */
  vary(field: string): void;
};

const refuse = (Err: new (m: string, d?: object) => Error, message: string, details: Record<string, unknown>) => new Err(message, details);

const startOfUtcDay = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

/**
 * POST /api/me/export[?photos=1] (docs/contracts/export.md): the signed-in user's export as a streamed
 * zip. One at a time and EXPORTS_PER_DAY a day, read from this type's rows under a per-user lock; a
 * row per export holds its status, bytes and counts, never contents. A failure after the first byte
 * aborts the stream (no central directory), and the app treats that as a failed export.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  /** The caps (export.md §1), from `api.export` config when set (tests lower them), else the contract's. */
  const limit = (key: 'maxBytes' | 'maxRows', fallback: number): number => {
    const v = strapi.config.get(`api.export.${key}`) as unknown;
    return typeof v === 'number' && v > 0 ? v : fallback;
  };
  return {
  async create(ctx: Ctx) {
    // #1039 (Security): the router answers HEAD for the GET route; it must never build an export,
    // write a row or use up a daily slot
    if (ctx.method === 'HEAD') {
      const refused = createError(405, 'Use GET or POST', { details: { code: 'method_not_allowed' } });
      refused.name = 'MethodNotAllowedError';
      throw refused;
    }
    const user = ctx.state.user;
    if (!user?.documentId) throw new errors.UnauthorizedError('Sign in first');
    const row = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: user.documentId }, select: ['id', 'documentId'] })) as { id: number; documentId: string } | null;
    if (!row) throw new errors.UnauthorizedError('Sign in first');

    // export.md §1: POST or GET, with or without ?photos=1; nothing else (a credential in the query,
    // ?access_token, ?token or ?jwt, is refused here like any other key: only the header authenticates)
    const keys = Object.keys(ctx.query ?? {});
    if (keys.some((k) => k !== 'photos') || (keys.includes('photos') && ctx.query.photos !== '1')) {
      throw refuse(errors.ValidationError as never, 'Only ?photos=1', { code: 'invalid_query' });
    }
    const photos = ctx.query.photos === '1';
    const now = new Date();

    // The limits and the size check, and the running row, under one per-user lock
    const started = await withSharedLock(strapi, `data-export:${row.id}`, async () => {
      const running = await strapi.db.query(UID).count({ where: { owner: { id: row.id }, status: 'running', createdAt: { $gt: new Date(now.getTime() - RUNNING_STALE_MS) } } });
      if (running > 0) {
        const conflict = createError(409, 'An export is already running', { details: { code: 'export_in_progress' } });
        conflict.name = 'ConflictError';
        throw conflict;
      }
      // Only finished (or running) exports use up the daily 3, so a dropped download can be retried (App 2 on #1032);
      // every attempt counts toward the daily attempt cap
      const since = { $gte: startOfUtcDay(now) };
      const used = await strapi.db.query(UID).count({ where: { owner: { id: row.id }, createdAt: since, status: { $in: ['done', 'running'] } } });
      const attempts = await strapi.db.query(UID).count({ where: { owner: { id: row.id }, createdAt: since } });
      if (used >= EXPORTS_PER_DAY || attempts >= EXPORT_ATTEMPTS_PER_DAY) {
        const retryAfter = Math.ceil((startOfUtcDay(now).getTime() + 86_400_000 - now.getTime()) / 1000);
        ctx.set('Retry-After', String(retryAfter));
        throw refuse(errors.RateLimitError as never, 'Too many exports today', { code: 'export_rate_limited', retryAfter });
      }
      if ((await countRows(strapi, row.id, photos)) > limit('maxRows', EXPORT_MAX_ROWS)) {
        await strapi.db.query(UID).create({ data: { owner: row.id, status: 'too_large', photos, finishedAt: now } });
        throw refuse(errors.PayloadTooLargeError as never, 'Too large to export', { code: 'export_too_large' });
      }
      return (await strapi.db.query(UID).create({ data: { owner: row.id, status: 'running', photos } })) as { id: number };
    });

    const out = new PassThrough();
    ctx.status = 200;
    ctx.set('Content-Type', 'application/zip');
    ctx.set('Content-Disposition', `attachment; filename="nokaru-export-${now.toISOString().slice(0, 10)}.zip"`);
    ctx.set('Cache-Control', 'private, no-store');
    // #1039: a GET is now possible; no shared cache may store or serve it. Appended, never set, so
    // the CORS middleware's Vary: Origin stays
    ctx.vary('Authorization');
    ctx.body = out;

    // A client that goes away must stop the build (no hung task holding rows): a write settles on
    // drain, and fails on close or error; a destroyed stream fails at once
    const gone = () => new Error('export stream closed');
    const write = (chunk: Buffer) =>
      new Promise<void>((resolve, reject) => {
        if (out.destroyed || out.writableEnded) return reject(gone());
        if (out.write(chunk)) return resolve();
        const done = (err?: Error) => {
          out.off('drain', onDrain);
          out.off('close', onClose);
          out.off('error', onError);
          if (err) reject(err);
          else resolve();
        };
        const onDrain = () => done();
        const onClose = () => done(gone());
        const onError = (err: Error) => done(err);
        out.once('drain', onDrain);
        out.once('close', onClose);
        out.once('error', onError);
      });
    // export.md §1: the worst case is under 120 s; past EXPORT_DEADLINE_MS the export is cut and marked failed
    const deadline = setTimeout(() => out.destroy(new Error('export deadline')), EXPORT_DEADLINE_MS);
    deadline.unref?.();
    const zip = new ZipWriter(write, now);
    void (async () => {
      try {
        const result = await buildExport(strapi, row, zip, { photos, now, maxBytes: limit('maxBytes', EXPORT_MAX_BYTES) });
        await zip.finish();
        // #1079: done before the response ends, so a client holding the whole zip never meets a row
        // still `running` (a quick next export was a 409). If this fails, the catch cuts the stream
        await strapi.db.query(UID).update({ where: { id: started.id }, data: { status: 'done', bytes: zip.bytesWritten, counts: Object.fromEntries(result.files.map((f) => [f.name, f.rows])), finishedAt: new Date() } });
        out.end();
      } catch (error) {
        // Bytes may be out already: no status can follow, so the stream is cut (no central directory)
        out.destroy(error instanceof Error ? error : new Error('export failed'));
        await strapi.db.query(UID).update({ where: { id: started.id }, data: { status: error instanceof ExportTooLarge ? 'too_large' : 'failed', finishedAt: new Date() } }).catch(() => undefined);
        strapi.log.warn(`data-export: ${error instanceof ExportTooLarge ? 'too large' : 'failed'} (row ${started.id})`);
      } finally {
        clearTimeout(deadline);
      }
    })();
  },
};
};
