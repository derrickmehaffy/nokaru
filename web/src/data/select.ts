/**
 * Read models over a Dataset. The weight trend and the exercise library are the app's own code from
 * server/src/shared (@nokaru/shared), not re-implemented here (design spec §2.2, front end).
 */
import { emaTrend, type TrendPoint } from '@nokaru/shared/trend';
import { EXERCISE_LIBRARY } from '@nokaru/shared/gym/library';
import { addDays, dateRange, weekStart } from './dates';
import type { Dataset, Meal, Workout } from './types';

export interface DayTotals {
  date: string;
  calories: number;
  proteinG: number;
  meals: number;
  steps: number | null;
  waterMl: number | null;
  weightKg: number | null;
  dayOff: boolean;
  workout: boolean;
}

export function indexByDate(d: Dataset) {
  const meals = new Map<string, Meal[]>();
  for (const m of d.meals) meals.set(m.localDate, [...(meals.get(m.localDate) ?? []), m]);
  const steps = new Map(d.steps.map((s) => [s.localDate, s.steps]));
  const water = new Map(d.water.map((w) => [w.localDate, w.totalMl]));
  const weights = new Map(d.weighIns.map((w) => [w.localDate, w.weightKg]));
  const off = new Set(d.daysOff.map((o) => o.localDate));
  const gym = new Set(d.workouts.filter((w) => !w.deletedAt).map((w) => w.localDate));
  return { meals, steps, water, weights, off, gym };
}

export function dayTotals(d: Dataset, from: string, to: string): DayTotals[] {
  const ix = indexByDate(d);
  return dateRange(from, to).map((date) => {
    const ms = ix.meals.get(date) ?? [];
    return {
      date,
      calories: ms.reduce((s, m) => s + m.calories, 0),
      proteinG: Math.round(ms.reduce((s, m) => s + m.proteinG, 0)),
      meals: ms.length,
      steps: ix.steps.get(date) ?? null,
      waterMl: ix.water.get(date) ?? null,
      weightKg: ix.weights.get(date) ?? null,
      dayOff: ix.off.has(date),
      workout: ix.gym.has(date),
    };
  });
}

/** Average of the logged days only (days off and empty days don't drag it down). */
export function loggedAverage(days: DayTotals[], key: 'calories' | 'proteinG'): number | null {
  const logged = days.filter((d) => d.meals > 0 && !d.dayOff);
  if (!logged.length) return null;
  return logged.reduce((s, d) => s + d[key], 0) / logged.length;
}

export function average(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function weightTrend(d: Dataset): TrendPoint[] {
  return emaTrend(d.weighIns.map((w) => ({ localDate: w.localDate, weightKg: w.weightKg, measuredAt: w.measuredAt, manual: w.source !== 'health_connect' })));
}

/** kg per week from the trend over the last `days` days. */
export function weeklyRate(trend: TrendPoint[], today: string, days = 28): number | null {
  const recent = trend.filter((p) => p.localDate >= addDays(today, -days));
  if (recent.length < 2) return null;
  const a = recent[0];
  const b = recent[recent.length - 1];
  const span = (Date.parse(b.localDate) - Date.parse(a.localDate)) / 86_400_000;
  return span > 0 ? ((b.trendKg - a.trendKg) / span) * 7 : null;
}

/** Logged-day streak ending today or yesterday (a day off keeps it). */
export function streak(days: DayTotals[]): number {
  let n = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    const d = days[i];
    if (d.meals > 0) n++;
    else if (d.dayOff) continue;
    else if (i === days.length - 1) continue; // today not logged yet
    else break;
  }
  return n;
}

// ---------- gym ----------

type LibExercise = (typeof EXERCISE_LIBRARY.exercises)[number];
const BY_ID = new Map<string, { name: string; equipment: string }>();
for (const e of EXERCISE_LIBRARY.exercises as readonly LibExercise[]) {
  BY_ID.set(e.id, { name: e.name, equipment: e.equipment });
  for (const s of e.swaps) BY_ID.set(s.id, { name: s.name, equipment: s.equipment });
}

export const exerciseName = (id: string) => BY_ID.get(id)?.name ?? id;

export interface LiftPoint {
  date: string;
  workoutId: string;
  topWeight: number;
  topReps: number;
  volume: number;
  unit: 'kg' | 'lb';
}

/** Per exercise: its top working set and working volume in every session, oldest first. */
export function liftHistory(workouts: Workout[]): Map<string, LiftPoint[]> {
  const out = new Map<string, LiftPoint[]>();
  for (const w of workouts) {
    if (w.deletedAt) continue;
    const by = new Map<string, LiftPoint>();
    for (const s of w.sets) {
      if (s.warmup || !s.done || s.reps == null) continue;
      const id = s.swapId ?? s.exerciseId;
      const held = by.get(id) ?? { date: w.localDate, workoutId: w.id, topWeight: 0, topReps: 0, volume: 0, unit: s.unit };
      if (s.weight > held.topWeight || (s.weight === held.topWeight && s.reps > held.topReps)) {
        held.topWeight = s.weight;
        held.topReps = s.reps;
      }
      held.volume += s.weight * s.reps;
      by.set(id, held);
    }
    for (const [id, p] of by) out.set(id, [...(out.get(id) ?? []), p]);
  }
  return out;
}

export function workingSets(w: Workout): number {
  return w.sets.filter((s) => s.done && !s.warmup).length;
}

export function durationMin(w: Workout): number | null {
  return w.endedAt ? Math.round((Date.parse(w.endedAt) - Date.parse(w.startedAt)) / 60_000) : null;
}

/** Sessions per week (Monday start) for the last `weeks` weeks. */
export function sessionsPerWeek(workouts: Workout[], today: string, weeks: number): { week: string; count: number }[] {
  const start = weekStart(addDays(today, -7 * (weeks - 1)));
  return [...Array(weeks).keys()].map((i) => {
    const wk = addDays(start, i * 7);
    const end = addDays(wk, 6);
    return { week: wk, count: workouts.filter((w) => !w.deletedAt && w.localDate >= wk && w.localDate <= end).length };
  });
}
