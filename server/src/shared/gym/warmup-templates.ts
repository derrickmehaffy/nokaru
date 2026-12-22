import { z } from 'zod';

import { ClientId, DocumentId, IsoDateTime } from '../schemas';
import { exerciseLoad } from './library';
import { isPlanLift } from './plans';

/**
 * Saved warm-up templates per lift (docs/contracts/warmup-templates.md, #976): the ramp the user
 * warms up with on one lift, as shares of the working weight and reps. Percentages only: the app
 * turns them into weights (its plates, the empty bar); the server never does. Messages name the
 * field, never the value.
 */

/** §2: live templates per user. */
export const MAX_WARMUP_TEMPLATES = 200;
/** §1: sets in one template. An array, so a later 3 is this constant, not a migration. */
export const WARMUP_TEMPLATE_SETS_MAX = 2;

/** §1: one warm-up set, strict: a share of the working weight (20–95, steps of 5) and reps (1–20). */
export const WarmupSet = z
  .object({
    pct: z.int().min(20).max(95).multipleOf(5),
    reps: z.int().min(1).max(20),
  })
  .strict();
export type WarmupSet = z.infer<typeof WarmupSet>;

/** §1: 1–2 sets, lightest first, each `pct` strictly above the one before (400 at `sets.<i>.pct`). */
export const WarmupSets = z
  .array(WarmupSet)
  .min(1)
  .max(WARMUP_TEMPLATE_SETS_MAX)
  .superRefine((sets, ctx) => {
    for (let i = 1; i < sets.length; i++) {
      if (sets[i].pct <= sets[i - 1].pct) ctx.addIssue({ code: 'custom', path: [i, 'pct'], message: 'Each set heavier than the one before' });
    }
  });

/**
 * §1: a lift a template can hold: one the plan builder takes (`isPlanLift`, a closed set) and loaded
 * with external weight. The app ramps by weight only for those (assisted lifts get no warm-up sets;
 * bodyweight and band lifts the weightless "easy" one), so the server never stores what it can't apply.
 */
export const isWarmupTemplateLift = (id: unknown): id is string => isPlanLift(id) && exerciseLoad(id) === 'external';

/**
 * §1: what a client sends, strict. `exerciseId` is an {@link isWarmupTemplateLift} and fixed at create (strip-owner drops it on update). Plain, so an update can take
 * `.partial()`; one live row per lift and the cap are document/warmup-template-rules.ts.
 */
export const WarmupTemplateInput = z
  .object({
    clientId: ClientId,
    exerciseId: z.string().refine(isWarmupTemplateLift, { message: 'A weighted lift from the Nokaru library' }),
    sets: WarmupSets,
  })
  .strict();
export type WarmupTemplateInput = z.infer<typeof WarmupTemplateInput>;

/** A stored template, as a pull returns it. */
export const WarmupTemplate = WarmupTemplateInput.extend({
  documentId: DocumentId,
  deletedAt: IsoDateTime.nullable(),
  updatedAt: IsoDateTime,
});
export type WarmupTemplate = z.infer<typeof WarmupTemplate>;
