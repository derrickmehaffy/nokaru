/**
 * The body sites as the row's fields (`waistCm` …), from the shared `BODY_SITES`
 * (docs/contracts/body-measurements.md §1), in the shared order: waist first.
 */
import { BODY_SITES } from '@nokaru/shared';

export const BODY_FIELDS = BODY_SITES.map((s) => `${s}Cm` as const);
export type BodyField = (typeof BODY_FIELDS)[number];
