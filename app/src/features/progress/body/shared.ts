/**
 * LOCAL STAND-IN for the shared body-measurements schema (design 2026-12-02-p10-body-tracking §1),
 * so app PR A can be built while Build: Server's contract PR lands. When `@nokaru/shared` exports
 * `BodyMeasurementInput`, `BodyMeasurement` and `bodyIssues`, this file is deleted and importers
 * switch to them: the names and rules here are the design's.
 */
import { ClientId, IsoDateTime, LocalDate } from '@nokaru/shared';
import { z } from 'zod';

export const BODY_SITES = ['waistCm', 'hipsCm', 'chestCm', 'armCm', 'thighCm'] as const;
export type BodySite = (typeof BODY_SITES)[number];

const oneDecimal = (v: number) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9;
const Cm = z.number().min(20).max(250).refine(oneDecimal, { message: 'At most 1 decimal' });
const Nullable = <T extends z.ZodType>(schema: T) => schema.nullable().optional();

export const BodyMeasurementInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  measuredAt: IsoDateTime,
  waistCm: Nullable(Cm),
  hipsCm: Nullable(Cm),
  chestCm: Nullable(Cm),
  armCm: Nullable(Cm),
  thighCm: Nullable(Cm),
  armSide: Nullable(z.enum(['left', 'right'])),
});
export type BodyMeasurementInput = z.input<typeof BodyMeasurementInput>;

/** The cross-field rules, on the row as it will be stored. Messages name the field, never the value. */
export function bodyIssues(row: Record<string, unknown>): Array<{ path: string[]; message: string; code: 'body_measurement_empty' | 'body_arm_side_without_arm' }> {
  const out: ReturnType<typeof bodyIssues> = [];
  if (BODY_SITES.every((k) => row[k] == null)) out.push({ path: ['waistCm'], message: 'At least one measurement', code: 'body_measurement_empty' });
  if (row.armSide != null && row.armCm == null) out.push({ path: ['armSide'], message: 'Only with armCm', code: 'body_arm_side_without_arm' });
  return out;
}
