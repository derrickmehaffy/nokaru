/**
 * Progress: the strength series per lift (app/src/features/progress/lifts.ts: the top working weight
 * in each session, loaded moves only, a swap is its own exercise, mixed units converted to the
 * series' unit and said so) and the gym volume per week.
 */
import { exerciseLoad } from '@nokaru/shared/gym/library';
import { topWorkingWeight, type WeightUnit } from '@nokaru/shared/gym/rules';
import { kgToLb, lbToKg } from '@nokaru/shared/units';
import type { WorkoutSession } from '@nokaru/shared/schemas';
import { liftName } from '../../data/gym';

export interface LiftPoint {
  date: string;
  sessionId: string;
  weight: number;
  unit: WeightUnit;
  reps: number;
  /** In the series' unit. */
  value: number;
}

export interface LiftSeries {
  exerciseId: string;
  name: string;
  unit: WeightUnit;
  converted: boolean;
  points: LiftPoint[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const convert = (w: number, from: WeightUnit, to: WeightUnit) => (from === to ? w : round1(to === 'lb' ? kgToLb(w) : lbToKg(w)));

/** Every loaded lift's series, the most recently done first. */
export function liftSeries(rows: readonly WorkoutSession[]): LiftSeries[] {
  const sorted = [...rows].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.sequenceNo - b.sequenceNo);
  const raw = new Map<string, Omit<LiftPoint, 'value'>[]>();
  for (const row of sorted) {
    const by = new Map<string, WorkoutSession['sets']>();
    for (const s of row.sets ?? []) {
      const id = s.swapId ?? s.exerciseId;
      by.set(id, [...(by.get(id) ?? []), s]);
    }
    for (const [id, sets] of by) {
      if (exerciseLoad(id) !== 'external') continue;
      const top = topWorkingWeight(sets.map((s) => ({ ...s, reps: s.reps ?? null })), 'external');
      if (!top) continue;
      const reps = Math.max(0, ...sets.filter((s) => s.done && !s.warmup && !s.eased && s.weight === top.weight && s.unit === top.unit).map((s) => s.reps ?? 0));
      const list = raw.get(id) ?? [];
      list.push({ date: row.localDate, sessionId: (row as { documentId?: string }).documentId ?? row.clientId, weight: top.weight, unit: top.unit, reps });
      raw.set(id, list);
    }
  }
  const out: LiftSeries[] = [];
  for (const [id, pts] of raw) {
    const unit = pts[pts.length - 1].unit;
    out.push({ exerciseId: id, name: liftName(id), unit, converted: pts.some((p) => p.unit !== unit), points: pts.map((p) => ({ ...p, value: convert(p.weight, p.unit, unit) })) });
  }
  return out.sort((a, b) => b.points[b.points.length - 1].date.localeCompare(a.points[a.points.length - 1].date) || a.name.localeCompare(b.name));
}

/** Working volume (weight × reps of done working sets of loaded lifts) in `unit`. */
export function sessionVolume(row: WorkoutSession, unit: WeightUnit): number {
  let v = 0;
  for (const s of row.sets ?? []) {
    if (!s.done || s.warmup || s.reps == null) continue;
    if (exerciseLoad(s.swapId ?? s.exerciseId) !== 'external') continue;
    v += (s.unit === unit ? s.weight : unit === 'lb' ? kgToLb(s.weight) : s.weight * 0.45359237) * s.reps;
  }
  return v;
}
