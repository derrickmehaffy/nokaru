import type { AccountAction } from '../services/accounts';
import { STATUS } from '../services/signups';

type Ctx = {
  params: { documentId?: string; action?: string };
  request: { body?: unknown };
  state: { user?: { id: number } };
  status: number;
  body: unknown;
};

const DOCUMENT_ID = /^[a-z0-9]{1,64}$/;
const ACTIONS: readonly AccountAction[] = ['sign-out', 'disconnect-apps', 'resend-verification', 'unlock'];
const svc = () => strapi.plugin('nokaru-admin').service('accounts');

const MESSAGES: Record<string, string> = {
  not_found: 'No such account.',
  already_verified: 'This account has already verified its email address.',
};

const fail = (ctx: Ctx, status: number, message: string, code?: string) => {
  ctx.status = status;
  ctx.body = { data: null, error: { status, name: status === 404 ? 'NotFoundError' : status === 409 ? 'ConflictError' : 'ValidationError', message, ...(code ? { details: { code } } : {}) } };
};

const adminIdOf = (ctx: Ctx) => {
  const id = ctx.state.user?.id;
  if (typeof id !== 'number') throw new Error('nokaru-admin: no admin user on an authenticated admin route');
  return id;
};

export default () => ({
  /**
   * POST /accounts/lookup { email }: a POST, so the address never sits in a URL or an access log.
   * Exact address only; 404 when there's none.
   */
  async lookup(ctx: Ctx) {
    const body = ctx.request.body as { email?: unknown } | undefined;
    const email = body?.email;
    if (typeof email !== 'string' || email.length > 254 || email.trim().split('@').length !== 2) return fail(ctx, 400, 'email must be one address');
    const account = await svc().lookup(adminIdOf(ctx), email);
    if (!account) return fail(ctx, 404, MESSAGES.not_found, 'not_found');
    ctx.body = { data: account };
  },

  /** GET /accounts/:documentId/connected-apps: the live grants, never a token. */
  async connectedApps(ctx: Ctx) {
    const id = ctx.params.documentId ?? '';
    if (!DOCUMENT_ID.test(id)) return fail(ctx, 400, 'Invalid documentId');
    const apps = await svc().connectedApps(adminIdOf(ctx), id);
    if (!apps) return fail(ctx, 404, MESSAGES.not_found, 'not_found');
    ctx.body = { data: apps };
  },

  /** POST /accounts/:documentId/:action: sign-out, disconnect-apps, resend-verification or unlock. */
  async act(ctx: Ctx) {
    const id = ctx.params.documentId ?? '';
    const action = ctx.params.action as AccountAction;
    if (!DOCUMENT_ID.test(id)) return fail(ctx, 400, 'Invalid documentId');
    if (!ACTIONS.includes(action)) return fail(ctx, 404, 'No such action');
    const { result, account } = (await svc().act(adminIdOf(ctx), id, action)) as { result: keyof typeof STATUS; account?: unknown };
    if (result !== 'ok') return fail(ctx, STATUS[result], MESSAGES[result] ?? 'Refused.', result);
    ctx.body = { data: account };
  },
});
