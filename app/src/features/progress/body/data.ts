/**
 * Body measurements on this device (P10, design 2026-12-02-p10-body-tracking §2). One live row per
 * day: a measurement on a day that already has one updates it, and the update carries every value
 * together, so the cross-field rules hold on the row as sent. Each value is the average of two (or
 * three) readings, in cm to 1 decimal. Health data: never logged.
 *
 * The check-in's waist line (§2, Security S8) is worked out here when the check-in is shown, never
 * stored in its stats: the latest waist in the review week against the waist nearest 28 days before
 * it (21–35 days), shown only when the change is at least 2 cm.
 */
import { and, asc, between, eq, isNull } from 'drizzle-orm';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { validateInput } from '@/data/inputValidators';
import { emitEnqueued, enqueueInTx, type OutboxOp } from '@/data/outbox';
import { bodyMeasurements, type BodyMeasurementRow } from './schema';
import { BODY_FIELDS, type BodyField } from './sites';

/** Two readings further apart than this get a third (#430 §1: about 1% of a typical waist). */
export const THIRD_READING_OVER_CM = 1;
/** The check-in line shows a 4-week waist change only from this size (#430 §1: smaller is noise). */
export const WAIST_CHANGE_CM = 2;

const DAY_MS = 86_400_000;
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const round1 = (v: number) => Math.round(v * 10) / 10;

/** Whether two readings differ enough to offer a third. */
export const needsThird = (a: number, b: number) => Math.abs(a - b) > THIRD_READING_OVER_CM;

/** The saved value: the average of the readings, to 1 decimal. */
export function averageOf(readings: readonly number[]): number {
  return round1(readings.reduce((s, r) => s + r, 0) / readings.length);
}

export function measurementOn(db: Db, localDate: string): BodyMeasurementRow | undefined {
  return db
    .select()
    .from(bodyMeasurements)
    .where(and(eq(bodyMeasurements.localDate, localDate), isNull(bodyMeasurements.deletedAt)))
    .get();
}

/** Live measurements from..to inclusive, oldest first. */
export function measurementsBetween(db: Db, from: string, to: string): BodyMeasurementRow[] {
  return db
    .select()
    .from(bodyMeasurements)
    .where(and(isNull(bodyMeasurements.deletedAt), between(bodyMeasurements.localDate, from, to)))
    .orderBy(asc(bodyMeasurements.localDate))
    .all();
}

export interface MeasurementWrite {
  localDate: string;
  measuredAt: string;
  /** The sites measured now (cm, averaged); others on the day's row stay as they were. */
  values: Partial<Record<BodyField, number>>;
  armSide?: 'left' | 'right' | null;
}

/**
 * Saves a day's measurements: a create, or an update of the day's row with every value. Validated
 * with the shared rules first; an invalid write throws ApiError('invalid') and writes nothing.
 */
export function saveMeasurement(db: Db, w: MeasurementWrite): void {
  const row = measurementOn(db, w.localDate);
  const base = Object.fromEntries(BODY_FIELDS.map((k) => [k, row?.[k] ?? null])) as Record<BodyField, number | null>;
  const values = { ...base, ...Object.fromEntries(Object.entries(w.values).map(([k, v]) => [k, round1(v as number)])) };
  const armSide = values.armCm == null ? null : (w.armSide ?? row?.armSide ?? null);
  const payload = { localDate: w.localDate, measuredAt: w.measuredAt, ...values, armSide };
  const op: OutboxOp = row
    ? { entity: 'body_measurements', clientId: row.clientId, op: 'update', payload }
    : { entity: 'body_measurements', clientId: newClientId(), op: 'create', payload };
  const body = op.op === 'create' ? { ...payload, clientId: op.clientId } : payload;
  const issues = validateInput('body_measurements', body, op.op === 'create' ? 'create' : 'update');
  if (issues && issues.length > 0) throw new ApiError('invalid', { message: `Invalid body_measurements ${op.op}`, issues });
  db.transaction((tx) => enqueueInTx(tx as unknown as Db, op));
  emitEnqueued();
}

export interface WaistChange {
  latestCm: number;
  changeCm: number;
}

/**
 * The check-in's waist change for the review week `from..to`: its latest waist against the waist
 * nearest 28 days before (21–35 days; the nearer to 28 wins, then the later). Null without both, or
 * when the change is under 2 cm.
 */
export function waistChange(rows: readonly Pick<BodyMeasurementRow, 'localDate' | 'waistCm'>[], from: string, to: string): WaistChange | null {
  const waists = rows.filter((r): r is { localDate: string; waistCm: number } => r.waistCm != null);
  const latest = waists.filter((r) => r.localDate >= from && r.localDate <= to).sort((a, b) => b.localDate.localeCompare(a.localDate))[0];
  if (!latest) return null;
  const before = waists
    .map((r) => ({ r, gap: days(r.localDate, latest.localDate) }))
    .filter((x) => x.gap >= 21 && x.gap <= 35)
    .sort((a, b) => Math.abs(a.gap - 28) - Math.abs(b.gap - 28) || b.r.localDate.localeCompare(a.r.localDate))[0];
  if (!before) return null;
  const changeCm = round1(latest.waistCm - before.r.waistCm);
  return Math.abs(changeCm) >= WAIST_CHANGE_CM ? { latestCm: latest.waistCm, changeCm } : null;
}
