import type { Core } from '@strapi/strapi';

import { MARKER_FIELDS, isMarked } from '../lib/mcp-marker';

/**
 * Route middleware on per-user create and update, first in the chain: drops what a client never
 * sets, so it is ignored rather than refused (a refusal would tell a caller whether a value exists).
 * - always: `owner`;
 * - on meal entries: the server-owned estimate fields (`notes` there is the model's; on other types
 *   it is the user's own text);
 * - on meal entries, weight entries and days off: the MCP marker (`addedBy`, `lastEditedBy`,
 *   `byClient`, lib/mcp-marker.ts), which only the server's MCP writers set (mcp-write.md req. 18);
 * - on update: `clientId` too. It is fixed at create (idempotency depends on it), and changing it to
 *   another user's value would otherwise answer differently from a free one. A kept lift's
 *   `exerciseId` and `addedAt` are fixed at create the same way (gym.md "Kept lifts"), and so is a
 *   warm-up template's `exerciseId` (warmup-templates.md §1).
 * The owner is set on create by document/owner.ts and the end-users "is the owner" condition
 * (EU-013 in docs/end-users-feedback.md).
 */
const SERVER_OWNED = ['owner'] as const;
const MEAL_SERVER_OWNED = ['estimateStatus', 'estimateError', 'notes', 'hasPhoto', 'estimateExact', 'estimateAdjustment', 'removedItems', 'fromLeftoverId'] as const;
const FIXED_AFTER_CREATE = ['clientId'] as const;
const KEPT_LIFT_FIXED = ['exerciseId', 'addedAt'] as const;
const WARMUP_TEMPLATE_FIXED = ['exerciseId'] as const;

export default (config: { uid?: string } | undefined, _ctx: { strapi: Core.Strapi }) => {
  const isMeal = config?.uid === 'api::meal-entry.meal-entry';
  const isKeptLift = config?.uid === 'api::kept-lift.kept-lift';
  const isWarmupTemplate = config?.uid === 'api::warmup-template.warmup-template';
  const marked = isMarked(config?.uid);
  return async (
    ctx: { request: { method: string; body?: { data?: Record<string, unknown> } } },
    next: () => Promise<void>
  ) => {
    const data = ctx.request.body?.data;
    if (data && typeof data === 'object') {
      for (const key of SERVER_OWNED) delete data[key];
      if (isMeal) for (const key of MEAL_SERVER_OWNED) delete data[key];
      if (marked) for (const key of MARKER_FIELDS) delete data[key];
      if (ctx.request.method !== 'POST') for (const key of FIXED_AFTER_CREATE) delete data[key];
      if (isKeptLift && ctx.request.method !== 'POST') for (const key of KEPT_LIFT_FIXED) delete data[key];
      if (isWarmupTemplate && ctx.request.method !== 'POST') for (const key of WARMUP_TEMPLATE_FIXED) delete data[key];
    }
    await next();
  };
};
