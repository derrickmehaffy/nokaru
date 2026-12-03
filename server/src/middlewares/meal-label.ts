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
    // The label replaces the items, so nothing is "removed" from them any more
    removedItems: [],
    // A label meal is no photo meal: a receipt mark goes with the source (photo.md "Receipt photos",
    // App 3: "Use the label numbers" on a receipt meal never fails on photo_kind_without_photo)
    photoKind: null,
  });
};

const TOTALS = ['calories', 'proteinG', 'items'] as const;

const near = (sent: unknown, expected: number, tolerance: number) => typeof sent === 'number' && Math.abs(sent - expected) <= tolerance + 1e-9;
const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;

/**
 * Whether an update only rescales the stored meal (meal-finetune.md §H, "Amount eaten"): `servings`
 * changes, and every number sent is the stored one × new servings ÷ old servings, within ±1 kcal and
 * ±0.1 g protein (the my-foods.md §3 rule). The rows keep their names and order. Then the photo
 * calibration note (`estimateAdjustment`) still describes the numbers, and stays (QA on #291).
 */
async function rescaleOnly(strapi: Core.Strapi, ctx: Ctx, data: Data): Promise<boolean> {
  if (!('servings' in data) || 'label' in data || !ctx.params.id || !ctx.state.user?.documentId) return false;
  const stored = (await strapi.db.query(MEAL).findOne({
    where: { documentId: ctx.params.id, owner: { documentId: ctx.state.user.documentId } },
    select: ['items', 'calories', 'proteinG', 'servings', 'estimateAdjustment'],
  })) as { items?: Array<{ name: string; calories: number; proteinG: number }> | null; calories?: number | null; proteinG?: number | string | null; servings?: number | string | null; estimateAdjustment?: number | string | null } | null;
  if (!stored || stored.estimateAdjustment === null || stored.estimateAdjustment === undefined) return false;
  const ratio = Number(data.servings) / (Number(stored.servings) || 1);
  if (!Number.isFinite(ratio) || ratio <= 0) return false;
  if ('items' in data) {
    const sent = Array.isArray(data.items) ? (data.items as Array<{ name?: unknown; calories?: unknown; proteinG?: unknown }>) : null;
    const before = Array.isArray(stored.items) ? stored.items : [];
    if (!sent || sent.length !== before.length) return false;
    for (let i = 0; i < sent.length; i++) {
      const s = sent[i];
      const b = before[i];
      if (typeof s.name !== 'string' || s.name.trim() !== b.name.trim()) return false;
      if (!near(s.calories, Math.round(b.calories * ratio + Number.EPSILON), 1) || !near(s.proteinG, round1(Number(b.proteinG) * ratio), 0.1)) return false;
    }
    return true;
  }
  // Totals only: within one rounding of the stored totals scaled
  if ('calories' in data && (stored.calories === null || stored.calories === undefined || !near(data.calories, Math.round(stored.calories * ratio + Number.EPSILON), 1))) return false;
  if ('proteinG' in data && !near(data.proteinG, round1(Number(stored.proteinG ?? 0) * ratio), 0.1)) return false;
  return true;
}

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
    // (camera contract S2). A pure rescale (§H's amount eaten) keeps it: the same numbers, scaled
    if ((TOTALS.some((key) => key in data) || 'label' in data) && !(await rescaleOnly(strapi, ctx, data))) data.estimateAdjustment = null;
    return next();
  };
};
