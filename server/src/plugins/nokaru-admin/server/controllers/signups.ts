import type { Core } from '@strapi/strapi';

import { BULK_MAX, STATUS, type Outcome } from '../services/signups';

type Ctx = {
  params: { documentId?: string };
  query: Record<string, unknown>;
  request: { body?: unknown };
  state: { user?: { id: number } };
  status: number;
  body: unknown;
};

const DOCUMENT_ID = /^[a-z0-9]{1,64}$/;
const svc = () => strapi.plugin('nokaru-admin').service('signups');

const MESSAGES: Record<string, string> = {
  not_found: 'No such account.',
  not_pending: 'This account is not waiting for approval.',
  not_verified: 'This account has not verified its email address yet.',
  has_data: 'This account has logged data, so it is not deleted. Ban it from the account tools instead.',
};

const badRequest = (ctx: Ctx, message: string) => {
  ctx.status = 400;
  ctx.body = { data: null, error: { status: 400, name: 'ValidationError', message } };
};

/** One outcome as the answer: 200 with the roles, or the refusal with its code. */
const answer = (ctx: Ctx, outcome: Outcome) => {
  const status = STATUS[outcome.result];
  ctx.status = status === 200 && !outcome.roles ? 204 : status;
  ctx.body =
    status === 200
      ? outcome.roles
        ? { data: { documentId: outcome.documentId, roles: outcome.roles } }
        : undefined
      : { data: null, error: { status, name: status === 404 ? 'NotFoundError' : 'ConflictError', message: MESSAGES[outcome.result], details: { code: outcome.result } } };
};

const adminIdOf = (ctx: Ctx) => {
  const id = ctx.state.user?.id;
  if (typeof id !== 'number') throw new Error('nokaru-admin: no admin user on an authenticated admin route');
  return id;
};

export default (_: { strapi: Core.Strapi }) => ({
  /** GET /signups?page=: Pending accounts, newest first. */
  async list(ctx: Ctx) {
    const raw = ctx.query.page ?? '1';
    const page = typeof raw === 'string' && /^\d{1,6}$/.test(raw) ? Number(raw) : NaN;
    if (!(page >= 1)) return badRequest(ctx, 'page must be a positive whole number');
    ctx.body = await svc().list(page);
  },

  /** POST /signups/:documentId/approve */
  async approve(ctx: Ctx) {
    const id = ctx.params.documentId ?? '';
    if (!DOCUMENT_ID.test(id)) return badRequest(ctx, 'Invalid documentId');
    answer(ctx, await svc().approve(adminIdOf(ctx), id));
  },

  /** POST /signups/:documentId/reject: deletes the Pending account (204), or refuses. */
  async reject(ctx: Ctx) {
    const id = ctx.params.documentId ?? '';
    if (!DOCUMENT_ID.test(id)) return badRequest(ctx, 'Invalid documentId');
    answer(ctx, await svc().reject(adminIdOf(ctx), id));
  },

  /** POST /signups/approve { documentIds }: up to 50, each re-checked; per-id results. */
  async approveMany(ctx: Ctx) {
    const body = ctx.request.body as { documentIds?: unknown } | undefined;
    const ids = body?.documentIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > BULK_MAX || !ids.every((v) => typeof v === 'string' && DOCUMENT_ID.test(v))) {
      return badRequest(ctx, `documentIds must be 1 to ${BULK_MAX} documentIds`);
    }
    const outcomes = (await svc().approveMany(adminIdOf(ctx), ids as string[])) as Outcome[];
    ctx.body = { data: outcomes.map((o) => ({ documentId: o.documentId, result: o.result, ...(o.roles ? { roles: o.roles } : {}) })) };
  },
});
