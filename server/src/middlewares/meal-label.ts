import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { labelTotals } from '../shared/label';
import type { LabelValues } from '../shared/schemas';

const MEAL = 'api::meal-entry.meal-entry';

type Data = Record<string, unknown>;
type Ctx = {
  params: { id?: string };
  request: { method: string; body?: { data?: Data } };
  state: { user?: { documentId?: string } };
};

/** A label entry's numbers: computed exactly from the label, never estimated. */
export const applyLabel = (data: Data, label: LabelValues, name: string) => {
  Object.assign(data, labelTotals(label, name), {
    source: 'label',
    estimateStatus: 'done',
    estimateError: null,
    estimateExact: true,
    notes: null,
  });
};

const TOTALS = ['calories', 'proteinG', 'items'] as const;

/**
 * Route middleware on meal-entry create and update, after validate-input and before meal-estimate:
 * - a `label` sets the entry's one item and its totals exactly (calories per serving × servings
 *   eaten), `estimateExact: true`, and source `label`. Totals the client sent are replaced, and no
 *   estimate runs (calories are set);
 * - `source: 'label'` without a label is refused (400);
 * - an update that sends a new label (a change of servings) rescales the same way;
 * - an update that edits the totals by hand, or removes the label, makes the entry no longer exact;
 * - removing the label (`label: null`) from a label entry also makes it `source: 'manual'`: its
 *   numbers are the user's now, and a row with `source: 'label'` and no label is one a client could
 *   never write (meal-finetune.md §A). Sending `source: 'label'` with `label: null` is refused.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    if (!data || typeof data !== 'object') return next();
    const label = data.label as LabelValues | null | undefined;

    if (ctx.request.method === 'POST') {
      if (label) applyLabel(data, label, String(data.description ?? ''));
      else if (data.source === 'label') {
        throw new errors.ValidationError('Invalid input', {
          issues: [{ path: ['label'], message: 'A label entry needs its label', code: 'custom' }],
        });
      }
      return next();
    }

    if ('label' in data) {
      if (label) {
        let name = typeof data.description === 'string' ? data.description : undefined;
        if (name === undefined && ctx.params.id && ctx.state.user?.documentId) {
          const current = (await strapi.db.query(MEAL).findOne({
            where: { documentId: ctx.params.id, owner: { documentId: ctx.state.user.documentId } },
            select: ['description'],
          })) as { description: string } | null;
          name = current?.description;
        }
        applyLabel(data, label, name ?? '');
      } else {
        data.estimateExact = false;
        if (data.source === 'label') {
          throw new errors.ValidationError('Invalid input', {
            issues: [{ path: ['source'], message: 'A label entry needs its label', code: 'custom' }],
          });
        }
        if (data.source === undefined && ctx.params.id && ctx.state.user?.documentId) {
          const current = (await strapi.db.query(MEAL).findOne({
            where: { documentId: ctx.params.id, owner: { documentId: ctx.state.user.documentId } },
            select: ['source'],
          })) as { source: string | null } | null;
          if (current?.source === 'label') data.source = 'manual';
        }
      }
    } else if (TOTALS.some((key) => key in data)) {
      data.estimateExact = false;
    }
    // A hand edit of the numbers (or a label) means they're no longer the adjusted photo estimate
    // (camera contract S2)
    if (TOTALS.some((key) => key in data) || 'label' in data) data.estimateAdjustment = null;
    return next();
  };
};
