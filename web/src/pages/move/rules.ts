/**
 * The gym's numbers for the web, ported as pure functions from the app (each block names its file):
 * the weight grid and steps, warm-up weights, the progression hint and starting weight, and "last
 * time" per variant, read from the server's own workout-session rows instead of the phone's SQLite.
 * The rules themselves (weekOf, setsFor, progressionHint, topWorkingWeight, selectExercise) are the
 * shared ones in @nokaru/shared/gym.
 */
import {
  exerciseLoad,
  highestPlanSequenceNo,
  isPlanSession,
  progressionHint,
  topWorkingWeight,
  type ProgressionHint,
  type WeightUnit,
  weekOf,
} from '@nokaru/shared/gym';
import { SLOTS } from '@nokaru/shared/gym/equipment';
import type { Gym, WorkoutSession, WorkoutSet } from '@nokaru/shared/schemas';
import { fmt } from './copy';

export type SlotId = (typeof SLOTS)[number];
export const SLOT_IDS = SLOTS as readonly SlotId[];
export type SessionRow = WorkoutSession & { documentId: string; updatedAt: string; deletedAt?: string | null };
export type GymRow = Gym & { documentId: string };

/* ---------- app/src/features/gym/plan.ts ---------- */

export const REST_SECONDS = 90;
export const MAX_WEIGHT = 2000;
export const weightStep = (unit: WeightUnit): number => (unit === 'lb' ? 5 : 2.5);

/** One press of the weight stepper: to the next multiple of the increment, never below 0 or above max. */
export function stepWeight(current: number, dir: 1 | -1, unit: WeightUnit, max = MAX_WEIGHT): number {
  const step = weightStep(unit);
  const units = current / step;
  const next = dir > 0 ? (Math.floor(units + 1e-9) + 1) * step : (Math.ceil(units - 1e-9) - 1) * step;
  return Math.min(max, Math.max(0, Math.round(next * 100) / 100));
}

/** A weight as entered: no trailing zeros, never converted. */
export const formatWeight = (w: number): string => (Number.isInteger(w) ? String(w) : String(Number(w.toFixed(2))));

/* ---------- app/src/features/gym/warmup.ts (grid only: the web does no plate maths) ---------- */

export const WARMUP_1_PCT = 0.5;
export const WARMUP_1_REPS = 8;
export const WARMUP_1_REST_SECONDS = 45;
export const WARMUP_2_PCT = 0.75;
export const WARMUP_2_REPS = 4;
export const WARMUP_2_REST_SECONDS = 60;
const RAMP_MIN_STEPS = 2;

const toH = (x: number) => Math.round(x * 100);
export function snapWarmup(target: number, unit: WeightUnit): number {
  const stepH = toH(weightStep(unit));
  return Math.max(0, (Math.floor(toH(target) / stepH) * stepH) / 100);
}

/** Warm-up 1 always; warm-up 2 (the ramp) only when it lands at least two steps above warm-up 1. */
export function warmupSteps(working: number, unit: WeightUnit): (1 | 2)[] {
  if (!(working > 0)) return [1];
  const w1 = snapWarmup(working * WARMUP_1_PCT, unit);
  const w2 = snapWarmup(working * WARMUP_2_PCT, unit);
  return Math.floor((toH(w2) - toH(w1)) / toH(weightStep(unit))) >= RAMP_MIN_STEPS ? [1, 2] : [1];
}

export function suggestedWarmupWeight(step: 1 | 2, working: number, unit: WeightUnit): number {
  if (!(working > 0)) return 0;
  return snapWarmup(working * (step === 2 ? WARMUP_2_PCT : WARMUP_1_PCT), unit);
}

/* ---------- app/src/features/gym/data.ts: last time per variant, from the rows ---------- */

export interface LastWeight {
  weight: number;
  unit: WeightUnit;
  reps: (number | null)[];
  sequenceNo: number;
  sets: WorkoutSet[];
  previousTop: { weight: number; unit: WeightUnit } | null;
  /** The gym that session was at (documentId), null for none. */
  gymId: string | null;
  localDate: string;
}

const LOOKBACK = 30;
const newestFirst = (a: SessionRow, b: SessionRow) => b.sequenceNo - a.sequenceNo || (b.startedAt < a.startedAt ? -1 : b.startedAt > a.startedAt ? 1 : 0);

/** Live sessions with sets, newest first (sequenceNo, then startedAt), as the app orders them. */
export function sessionsNewestFirst(rows: readonly SessionRow[]): SessionRow[] {
  return rows.filter((s) => !s.deletedAt).sort(newestFirst);
}

/**
 * Per variant (swapId ?? exerciseId): the newest session with a done working set, its top weight
 * (the heaviest; the least help when assisted), and the top of the next older one at the same gym
 * (the back-off rule). With `gymId`, this gym's sessions first, else the newest anywhere.
 */
export function lastWeights(rows: readonly SessionRow[], gymId: string | null): Record<string, LastWeight> {
  const withSets = sessionsNewestFirst(rows).filter((s) => (s.sets?.length ?? 0) > 0).slice(0, LOOKBACK * 2);
  const collect = (list: SessionRow[]) => {
    const out: Record<string, LastWeight> = {};
    for (const s of list) {
      const byVariant = new Map<string, WorkoutSet[]>();
      for (const set of s.sets ?? []) {
        const key = set.swapId ?? set.exerciseId;
        byVariant.set(key, [...(byVariant.get(key) ?? []), set]);
      }
      for (const [key, sets] of byVariant) {
        const top = topWorkingWeight(sets, exerciseLoad(key));
        if (!top) continue;
        const found = out[key];
        if (!found) {
          const working = sets.filter((x) => x.done && !x.warmup).sort((a, b) => a.setIndex - b.setIndex);
          out[key] = { weight: top.weight, unit: top.unit, reps: working.map((x) => x.reps), sequenceNo: s.sequenceNo, sets, previousTop: null, gymId: s.gymId ?? null, localDate: s.localDate };
        } else if (found.previousTop === null && s.sequenceNo <= found.sequenceNo && (s.gymId ?? null) === found.gymId) {
          found.previousTop = { weight: top.weight, unit: top.unit };
        }
      }
    }
    return out;
  };
  const here = collect(withSets.filter((s) => (s.gymId ?? null) === gymId).slice(0, LOOKBACK));
  const anywhere = collect(withSets.slice(0, LOOKBACK));
  return { ...anywhere, ...here };
}

/** app/src/features/gym/lastUsed.ts: per slot, what the newest session at this gym did for it. */
export function lastUsedBySlot(rows: readonly SessionRow[], gymId: string | null): Record<SlotId, string | null> {
  const out = Object.fromEntries(SLOT_IDS.map((s) => [s, null])) as Record<SlotId, string | null>;
  const atGym = sessionsNewestFirst(rows).filter((s) => (s.sets?.length ?? 0) > 0 && (s.gymId ?? null) === gymId).slice(0, LOOKBACK);
  for (const s of atGym) {
    for (const slot of SLOT_IDS) {
      if (out[slot] !== null) continue;
      const set = s.sets.find((x) => x.exerciseId === slot);
      if (set) out[slot] = set.swapId ?? set.exerciseId;
    }
  }
  return out;
}

/** A strength session: at least one done working set (gym vectors, A1). */
export const isStrength = (s: Pick<SessionRow, 'sets'>): boolean => (s.sets ?? []).some((x) => x.done && !x.warmup);

/**
 * The next plan session's number (data.ts nextSequenceNo): with the server's `gymRepeats`, the
 * highest plan sequenceNo among strength sessions plus one; without it, the highest of any.
 */
export function nextSequenceNo(rows: readonly SessionRow[], gymRepeats: boolean): number {
  const strength = rows.filter((s) => !s.deletedAt && isStrength(s));
  if (gymRepeats) return highestPlanSequenceNo(strength) + 1;
  return strength.reduce((m, s) => Math.max(m, s.sequenceNo), 0) + 1;
}

/** The gym a new session is at (gymToday.ts preselectGym, without trips): the default, else the last one used, else the only one. */
export function pickGym(gyms: readonly GymRow[], rows: readonly SessionRow[]): GymRow | null {
  const live = gyms.filter((g) => !(g as { deletedAt?: string | null }).deletedAt);
  const def = live.find((g) => g.isDefault);
  if (def) return def;
  const lastId = sessionsNewestFirst(rows).find((s) => s.gymId)?.gymId;
  const last = live.find((g) => g.documentId === lastId);
  if (last) return last;
  return live.length === 1 ? live[0] : null;
}

/* ---------- app/src/features/gym/progress.ts ---------- */

const EPS = 1e-9;
const to2 = (n: number) => Math.round(n * 100) / 100;
function easierOnGrid(weight: number, unit: WeightUnit, assisted: boolean): number {
  const step = weightStep(unit);
  const units = weight / step;
  return to2((assisted ? Math.ceil(units - EPS) : Math.floor(units + EPS)) * step);
}

/** The next-session hint for one variant, put on the plate grid (#210). */
/** `repRange`: a plan lift's own (training-plans.md §6); absent, the rule's 8–12. */
export function hintFor(last: LastWeight | undefined, variantId: string, repRange?: { min: number; max: number }): ProgressionHint {
  const unit = last?.unit ?? 'lb';
  const load = exerciseLoad(variantId);
  const hint = progressionHint({
    lastSessionSets: last ? last.sets : null,
    increment: { value: weightStep(unit), unit },
    previousTopWeight: last?.previousTop ?? null,
    load,
    ...(repRange ? { repRange } : {}),
  });
  if (!last) return hint;
  if (hint.type === 'addWeight' && hint.unit === last.unit) return { ...hint, nextWeight: stepWeight(last.weight, 1, unit) };
  if (hint.type === 'reduceAssist' && hint.unit === last.unit) return { ...hint, nextWeight: stepWeight(last.weight, -1, unit) };
  if (hint.type === 'backOff') return { ...hint, nextWeight: easierOnGrid(hint.nextWeight, hint.unit, load === 'assisted') };
  return hint;
}

const raisesWeight = (h: ProgressionHint) => h.type === 'addWeight' || h.type === 'reduceAssist';

/** The weight a new session starts a variant at: the hint's when it changes it, else last time's; null with no history. */
export function startWeight(last: LastWeight | undefined, variantId: string, repRange?: { min: number; max: number }): { weight: number; unit: WeightUnit } | null {
  if (!last) return null;
  const hint = hintFor(last, variantId, repRange);
  if ((hint.type === 'backOff' || raisesWeight(hint)) && 'nextWeight' in hint) return { weight: hint.nextWeight, unit: hint.unit };
  return { weight: last.weight, unit: last.unit };
}

export function startWeightText(last: LastWeight | undefined, variantId: string, repRange?: { min: number; max: number }): { weightText: string; unit: WeightUnit | null } {
  const w = startWeight(last, variantId, repRange);
  return w ? { weightText: formatWeight(w.weight), unit: w.unit } : { weightText: '', unit: null };
}

/** Why today's weight is what it is, or the first-time line (the card's line under the lift's name). */
export function todayLine(last: LastWeight | undefined, variantId: string, repRange?: { min: number; max: number }): string {
  const load = exerciseLoad(variantId);
  if (!last) {
    if (load === 'bodyweight') return fmt('lift.firstTime.bodyweight', { lo: 10, hi: 12 });
    if (load === 'assisted') return fmt('lift.firstTime.assisted');
    if (load === 'band') return fmt('lift.firstTime.band');
    return fmt('lift.firstTime.loaded');
  }
  const hint = hintFor(last, variantId, repRange);
  const { min, max } = repRange ?? { min: 8, max: 12 };
  const top = Math.min(max + 3, 50);
  const w = (n: number, u: WeightUnit) => `${formatWeight(n)} ${u}`;
  if (hint.type === 'addWeight') return fmt('lift.today.addWeight.to', { weight: w(hint.nextWeight, hint.unit), max });
  if (hint.type === 'reduceAssist') return fmt('lift.today.reduceAssist.to', { weight: w(hint.nextWeight, hint.unit), max });
  if (hint.type === 'backOff') return fmt('lift.today.backOff', { weight: w(hint.nextWeight, hint.unit), min });
  if (hint.type === 'repsTo12') return fmt('hint.repsTo12', { max });
  if (hint.type === 'harder' || hint.type === 'unassisted') return fmt(hint.copyKey);
  if (hint.type === 'repsTo15') return fmt('hint.repsTo15', { top }).replace('Next time: ', 'Today: ');
  return fmt('plan.today.same', { weight: w(last.weight, last.unit) });
}

/** "Last time: 60 kg × 12, 10" (warm-ups never count). */
export function lastLine(last: LastWeight | undefined): string | null {
  if (!last) return null;
  const reps = last.reps.map((r) => r ?? '–').join(', ');
  const load = exerciseLoad(last.sets[0]?.swapId ?? last.sets[0]?.exerciseId ?? '');
  if (load === 'bodyweight' || load === 'band') return `Last time: ${reps} reps`;
  return `Last time: ${formatWeight(last.weight)} ${last.unit} × ${reps}`;
}

/* ---------- training-plans.md §5: a custom plan's position ---------- */

/**
 * `n`: the owner's live, finished sessions on that plan with at least one done working set. The rows
 * are the signed-in user's own (the sync pull), so another user's session can't count.
 */
export function planSessionsDone(rows: readonly SessionRow[], planId: string): number {
  return rows.filter((s) => s.planId === planId && !s.deletedAt && Boolean(s.endedAt) && (s.sets ?? []).some((x) => x.done && !x.warmup)).length;
}

/** A custom-plan session's number and week (§5): the highest built-in session's, or 1 and week 1 before any. */
export function planSessionNumbering(rows: readonly SessionRow[]): { sequenceNo: number; planWeek: number } {
  const strength = rows.filter((s) => !s.deletedAt);
  const top = highestPlanSequenceNo(strength);
  if (top === 0) return { sequenceNo: 1, planWeek: 1 };
  const row = strength.find((s) => isPlanSession(s) && s.sequenceNo === top);
  return { sequenceNo: top, planWeek: row?.planWeek ?? weekOf(top).planWeek };
}
