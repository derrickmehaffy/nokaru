import createError from 'http-errors';

import { isPerUser } from '../../lib/per-user';

type Context = { uid: string; action: string; params: { data?: Record<string, unknown> } };

const mentionsClientId = (text: unknown) => typeof text === 'string' && /client_?id/i.test(text);

/**
 * True for a write refused because its `clientId` is taken: Strapi's own unique check (a
 * ValidationError on `clientId`), or the database's unique index when two creates race past it
 * (SQLite `SQLITE_CONSTRAINT_UNIQUE`, Postgres `23505`, MySQL `ER_DUP_ENTRY`).
 */
export const isClientIdConflict = (error: unknown): boolean => {
  const e = error as {
    name?: string;
    message?: string;
    code?: string;
    constraint?: string;
    details?: { errors?: Array<{ path?: unknown[]; message?: string }> };
  };
  if (!e || typeof e !== 'object') return false;
  if (e.name === 'ValidationError') {
    return (e.details?.errors ?? []).some(
      (d) => Array.isArray(d.path) && d.path[0] === 'clientId' && /unique/i.test(d.message ?? '')
    );
  }
  const unique =
    e.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    e.code === '23505' ||
    e.code === 'ER_DUP_ENTRY' ||
    /UNIQUE constraint failed|duplicate key/i.test(e.message ?? '');
  return unique && (mentionsClientId(e.message) || mentionsClientId(e.constraint));
};

/**
 * Document Service middleware: a create of a per-user type whose `clientId` already exists answers
 * **409** (the client treats it as success and fetches by `filters[clientId][$eq]`). The body says
 * nothing about the existing row, which may belong to someone else.
 */
export const clientIdConflictMiddleware =
  () =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (!isPerUser(context.uid) || context.action !== 'create') return next();
    try {
      return await next();
    } catch (error) {
      if (isClientIdConflict(error)) {
        const conflict = createError(409, 'An entry with this clientId already exists');
        conflict.name = 'ConflictError';
        throw conflict;
      }
      throw error;
    }
  };
