const MEAL = 'api::meal-entry.meal-entry';
const USAGE = 'api::ai-usage.ai-usage';

type Ctx = { params: { documentId?: string }; state: { user?: { documentId?: string } }; status: number; body: unknown };

const notFound = (ctx: Ctx) => {
  ctx.status = 404;
  ctx.body = { data: null, error: { status: 404, name: 'NotFoundError', message: 'Not Found' } };
};

/**
 * GET /api/meal-entries/:documentId/estimate-info (developer options, spec §8.8: "show the model used
 * and the token count per estimate"). The owner's own meal only: anyone else's is a 404, the same as
 * none. It answers the usage ledger's rows for this meal, one per attempt, oldest first: the model
 * that answered and the tokens. Never the prompt, the cost or another user's data. A meal that was
 * never estimated (a label or a manual entry) has none. A deleted (tombstoned) meal is a 404, as
 * everywhere else.
 */
export default {
  async find(ctx: Ctx) {
    const userDocumentId = ctx.state.user?.documentId;
    const documentId = ctx.params.documentId ?? '';
    const owner = userDocumentId
      ? ((await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: userDocumentId }, select: ['id'] })) as { id: number } | null)
      : null;
    if (!owner || !/^[a-z0-9]{1,64}$/.test(documentId)) return notFound(ctx);
    // The owner first: someone else's meal is indistinguishable from none, and so is a deleted one
    const meal = (await strapi.db.query(MEAL).findOne({
      where: { documentId, owner: { id: owner.id }, deletedAt: null },
      select: ['clientId', 'estimateStatus'],
    })) as { clientId: string; estimateStatus: string | null } | null;
    if (!meal) return notFound(ctx);
    const rows = (await strapi.db.query(USAGE).findMany({
      where: { clientId: meal.clientId, owner: { id: owner.id } },
      select: ['model', 'inputTokens', 'outputTokens', 'createdAt'],
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      limit: 20,
    })) as Array<{ model: string | null; inputTokens: number | null; outputTokens: number | null; createdAt: string | Date }>;
    ctx.body = {
      data: {
        estimateStatus: meal.estimateStatus ?? null,
        attempts: rows.map((r) => ({
          model: r.model ?? null,
          inputTokens: r.inputTokens ?? 0,
          outputTokens: r.outputTokens ?? 0,
          at: new Date(r.createdAt).toISOString(),
        })),
      },
    };
  },
};
