import type { Core } from '@strapi/strapi';
import createError from 'http-errors';
import { z } from 'zod';

import { aiFakeOn } from '../../../lib/ai-fake';
import { recipeFromJsonLd, readPage } from '../../../lib/recipe-page';
import { ImportFailed, checkUrl, fetchPage, importDispatcher, ownHosts, siteOf, undiciHop, type HopFn } from '../../../lib/safe-fetch';
import { consumeRate } from '../../../lib/shared-attempts';
import { DEFAULT_PHOTO_MODEL } from '../../../services/estimator/anthropic';
import { RECIPE_MAX_TOKENS, toRecipe, type RecipePhotoEstimator, type RecipePhotoResult } from '../../../services/estimator/recipe-photo';
import { isRefusal, reserve, settle, type Reservation } from '../../../services/ledger';
import { RecipeImportInput, type RecipeImportResult, type RecipePhotoEstimate } from '../../../shared/schemas';
import { RECIPE_IMPORTS_PER_DAY } from '../../photo/controllers/photo';

type Ctx = {
  request: { body?: { data?: unknown }; headers: Record<string, string | string[] | undefined> };
  state: { user?: { documentId?: string } };
  set(name: string, value: string): void;
  body: unknown;
};

/** §5.4–§5.5: one deadline for the whole import, and the limits. */
export const IMPORT_LIMITS = { deadlineMs: 5_000, perUserMinute: 5, inFlight: 4, serverMinute: 30 } as const;

const fail = (status: number, code: string, message: string): never => {
  throw createError(status, message, { details: { code } });
};

const FakeKind = z.enum(['recipe', 'recipe-noperserving', 'unknown']);

/** The fetch seam: the real one makes a dispatcher of its own for this import and closes it after. */
export type PageFetcher = (url: URL, signal: AbortSignal) => Promise<string>;
const realFetcher: PageFetcher = async (url, signal) => {
  const dispatcher = importDispatcher();
  try {
    const hop: HopFn = undiciHop(dispatcher);
    return await fetchPage(url, hop, signal);
  } finally {
    await dispatcher.destroy().catch(() => undefined);
  }
};

/**
 * POST /api/recipes/import (recipe-import.md §5). In order: the body (400 `invalid_url`), the
 * address before any lookup, the caller's limits (counted first: a failure counts), the server-wide
 * limits (503), then the fetch and the read within one deadline. Every failure to fetch is 422
 * `import_failed`. Nothing here stores or logs the address or the page.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  let inFlight = 0;
  let fetcher: PageFetcher = realFetcher;

  return {
    /** For tests: the fetch, swapped. */
    useFetcher(f: PageFetcher | null) {
      fetcher = f ?? realFetcher;
    },

    async import(ctx: Ctx) {
      ctx.set('Cache-Control', 'private, no-store');
      const input = RecipeImportInput.safeParse(ctx.request.body?.data);
      if (!input.success) return fail(400, 'invalid_url', 'url is a web address of at most 2,048 characters');
      let start: URL;
      try {
        new URL(input.data.url);
      } catch {
        return fail(400, 'invalid_url', 'url is a web address of at most 2,048 characters');
      }

      const user = ctx.state.user?.documentId as string;
      // §5.5: the caller's limits, counted first (a failed fetch counts)
      for (const [scope, max, windowMs] of [
        ['recipe-import', RECIPE_IMPORTS_PER_DAY, 86_400_000],
        ['recipe-import-minute', IMPORT_LIMITS.perUserMinute, 60_000],
      ] as const) {
        const used = await consumeRate(strapi, scope, user, max, windowMs);
        if (!used.ok) {
          ctx.set('Retry-After', String(used.retryAfter));
          return fail(429, 'too_many_imports', 'Too many imports: try again later');
        }
      }

      try {
        start = checkUrl(input.data.url, ownHosts());
      } catch {
        return fail(422, 'import_failed', 'That page could not be imported');
      }

      // §5.5: the server-wide limits. The in-flight slot is taken when it's checked, with no await in
      // between, so concurrent imports can't all pass the check; it's released however this ends
      if (inFlight >= IMPORT_LIMITS.inFlight) {
        ctx.set('Retry-After', '10');
        return fail(503, 'import_unavailable', 'Importing links is paused: try again later');
      }
      inFlight++;
      let estimate: RecipePhotoEstimate;
      try {
        const budget = await consumeRate(strapi, 'recipe-import-server', 'server', IMPORT_LIMITS.serverMinute, 60_000);
        if (!budget.ok) {
          ctx.set('Retry-After', String(budget.retryAfter));
          return fail(503, 'import_unavailable', 'Importing links is paused: try again later');
        }
        const deadline = AbortSignal.timeout(IMPORT_LIMITS.deadlineMs);
        let html: string;
        try {
          html = await fetcher(start, deadline);
        } catch {
          return fail(422, 'import_failed', 'That page could not be imported');
        }
        if (deadline.aborted) return fail(422, 'import_failed', 'That page could not be imported');
        // §5.6: parsed inside the same deadline
        const page = readPage(html);
        if (deadline.aborted) return fail(422, 'import_failed', 'That page could not be imported');
        const fromLd = recipeFromJsonLd(page.jsonLd);
        const ld = fromLd ? toRecipe(fromLd) : null;
        if (ld && ld.kind === 'recipe') {
          estimate = ld;
        } else if (!page.text) {
          estimate = { kind: 'unknown', wanted: 'recipe' };
        } else {
          estimate = await viaModel(ctx, page.text);
        }
      } finally {
        inFlight--;
      }
      const body: RecipeImportResult = { ...estimate, site: siteOf(start) } as RecipeImportResult;
      ctx.body = { data: body };
    },
  };

  /** §5.6 step 2: the visible text, read by the model as one estimate, reserved before the call. */
  async function viaModel(ctx: Ctx, text: string): Promise<RecipePhotoEstimate> {
    const documentId = ctx.state.user?.documentId as string;
    const owner = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number } | null;
    if (!owner) return fail(403, 'forbidden', 'Forbidden');
    const reader = (strapi.service('api::estimator.estimator') as unknown as { getRecipe(): RecipePhotoEstimator }).getRecipe();
    const model = reader.model ?? process.env.AI_MODEL_PHOTO ?? DEFAULT_PHOTO_MODEL;
    const reservation = await reserve(strapi, { ownerId: owner.id, clientId: null, model, maxOutputTokens: RECIPE_MAX_TOKENS });
    if (reservation === 'daily_limit') fail(429, 'daily_limit', '60 estimates today: try again tomorrow');
    if (reservation === 'user_budget') fail(429, 'user_budget', "You've used this month's AI allowance");
    if (reservation === 'budget') fail(429, 'budget', "This month's AI budget is spent");
    if (isRefusal(reservation)) fail(409, 'in_flight', 'An estimate is already running');
    const header = ctx.request.headers['x-fake-kind'];
    const fakeKind = aiFakeOn() ? FakeKind.safeParse(Array.isArray(header) ? header[0] : header).data : undefined;
    const result: RecipePhotoResult = await reader.readText({ text, ...(fakeKind ? { fakeKind } : {}) });
    await settle(strapi, reservation as Reservation, model, result.usage);
    if (result.status === 'failed') fail(502, result.error, 'The page could not be read');
    return (result as Extract<RecipePhotoResult, { status: 'ok' }>).estimate;
  }
};

export { ImportFailed };
