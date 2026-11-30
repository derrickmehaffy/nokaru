import { NoticeInvalid } from '../services/notices';

type Ctx = {
  params: { documentId?: string };
  request: { body?: unknown };
  state: { user?: { id: number } };
  status: number;
  body: unknown;
};

const DOCUMENT_ID = /^[a-z0-9]{1,64}$/;
const svc = () => strapi.plugin('nokaru-admin').service('notices');

const fail = (ctx: Ctx, status: number, message: string) => {
  ctx.status = status;
  ctx.body = { data: null, error: { status, name: status === 404 ? 'NotFoundError' : 'ValidationError', message } };
};
const adminIdOf = (ctx: Ctx) => {
  const id = ctx.state.user?.id;
  if (typeof id !== 'number') throw new Error('nokaru-admin: no admin user on an authenticated admin route');
  return id;
};
const dataOf = (ctx: Ctx) => {
  const body = ctx.request.body as { data?: unknown } | undefined;
  const data = body?.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
};

/** A rule refusal is a 400 with the rule in words; anything else is the server's own error. */
const guarded = async (ctx: Ctx, work: () => Promise<void>) => {
  try {
    await work();
  } catch (error) {
    if (error instanceof NoticeInvalid) return fail(ctx, 400, error.message);
    throw error;
  }
};

export default () => ({
  async list(ctx: Ctx) {
    ctx.body = { data: await svc().list() };
  },

  async create(ctx: Ctx) {
    const data = dataOf(ctx);
    if (!data) return fail(ctx, 400, 'Send the notice as { data }');
    await guarded(ctx, async () => {
      const created = await svc().create(adminIdOf(ctx), data);
      ctx.status = 201;
      ctx.body = { data: { id: created.documentId } };
    });
  },

  async update(ctx: Ctx) {
    const id = ctx.params.documentId ?? '';
    const data = dataOf(ctx);
    if (!DOCUMENT_ID.test(id)) return fail(ctx, 400, 'Invalid documentId');
    if (!data) return fail(ctx, 400, 'Send the changes as { data }');
    await guarded(ctx, async () => {
      const updated = await svc().update(adminIdOf(ctx), id, data);
      if (!updated) return fail(ctx, 404, 'No such notice');
      ctx.body = { data: { id } };
    });
  },

  async end(ctx: Ctx) {
    const id = ctx.params.documentId ?? '';
    if (!DOCUMENT_ID.test(id)) return fail(ctx, 400, 'Invalid documentId');
    await guarded(ctx, async () => {
      const ended = await svc().end(adminIdOf(ctx), id);
      if (!ended) return fail(ctx, 404, 'No such notice');
      ctx.body = { data: { id } };
    });
  },

  async getAppConfig(ctx: Ctx) {
    ctx.body = { data: await svc().appConfig() };
  },

  async setAppConfig(ctx: Ctx) {
    const data = dataOf(ctx);
    if (!data || !('minVersionCode' in data)) return fail(ctx, 400, 'Send { data: { minVersionCode } }');
    await guarded(ctx, async () => {
      await svc().setMinVersionCode(adminIdOf(ctx), data.minVersionCode);
      ctx.body = { data: await svc().appConfig() };
    });
  },
});
