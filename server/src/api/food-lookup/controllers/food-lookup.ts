import type { Core } from '@strapi/strapi';
import createError from 'http-errors';

import { consumeRate } from '../../../lib/shared-attempts';
import { BarcodeLookupInput, toGtin14, type BarcodeMyFoodResult } from '../../../shared/schemas';
import type { Lookup } from '../services/food-lookup';

type Ctx = {
  request: { body?: { data?: unknown } };
  state: { user?: { documentId?: string } };
  set(name: string, value: string): void;
  body: unknown;
};

/** Per user, cache hits included, on HMAC-hashed keys in the shared attempts store (§3). */
export const USER_LIMITS = [
  { scope: 'barcode-minute', max: 10, windowMs: 60_000 },
  { scope: 'barcode-day', max: 200, windowMs: 86_400_000 },
] as const;

const MY_FOOD = 'api::my-food.my-food';
/** The most foods a user keeps (my-foods.md §2): the own-foods check reads at most these. */
const MAX_FOODS = 300;

const fail = (status: number, code: string, message: string): never => {
  throw createError(status, message, { details: { code } });
};

/**
 * POST /api/foods/barcode (foods-barcode.md §1). The order: the code is checked (400, nothing
 * counted), then the feature (503 while off), then the caller's limits (429), then the lookup. Nothing
 * is logged here: no line ever pairs a barcode with a user.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async lookup(ctx: Ctx) {
    ctx.set('Cache-Control', 'private, no-store');
    const input = BarcodeLookupInput.safeParse(ctx.request.body?.data);
    if (!input.success) return fail(400, 'invalid_barcode', 'code is 8, 12, 13 or 14 digits with a valid check digit');
    const lookups = strapi.service('api::food-lookup.food-lookup') as unknown as { enabled(): boolean; lookup(code: string): Promise<Lookup> };
    const mine = input.data.myFoods === true;
    // Without the own-foods check, today's order: the feature first, before anything is counted
    if (!mine && !lookups.enabled()) {
      ctx.set('Retry-After', '3600');
      return fail(503, 'lookup_unavailable', 'Barcode lookup is off on this server');
    }
    const user = ctx.state.user?.documentId;
    if (typeof user !== 'string') return fail(401, 'unauthorized', 'Sign in first');
    for (const limit of USER_LIMITS) {
      const used = await consumeRate(strapi, limit.scope, user, limit.max, limit.windowMs);
      if (!used.ok) {
        ctx.set('Retry-After', String(used.retryAfter));
        return fail(429, 'too_many_lookups', 'Too many lookups: try again later');
      }
    }
    // package-photos.md §3a: the caller's own live foods first, by GTIN-14, the newest edit winning
    if (mine) {
      const want = toGtin14(input.data.code);
      const foods = (await strapi.db.query(MY_FOOD).findMany({
        where: { owner: { documentId: user }, deletedAt: null, barcode: { $notNull: true } },
        select: ['documentId', 'barcode'],
        orderBy: { updatedAt: 'desc' },
        limit: MAX_FOODS,
      })) as Array<{ documentId: string; barcode: string | null }>;
      const hit = foods.find((f) => typeof f.barcode === 'string' && toGtin14(f.barcode) === want);
      if (hit) {
        const body: BarcodeMyFoodResult = { found: true, barcode: input.data.code, myFood: { documentId: hit.documentId } };
        ctx.body = body;
        return;
      }
      if (!lookups.enabled()) {
        ctx.set('Retry-After', '3600');
        return fail(503, 'lookup_unavailable', 'Barcode lookup is off on this server');
      }
    }
    const result = await lookups.lookup(input.data.code);
    if (result.kind === 'unavailable') {
      ctx.set('Retry-After', String(result.retryAfter));
      return fail(503, 'lookup_unavailable', 'The lookup is unavailable: try again later');
    }
    ctx.body = result.body;
  },
});
