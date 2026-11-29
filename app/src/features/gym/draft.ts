/**
 * The in-progress gym session. Persisted to the SQLite kv-store on every
 * change so it survives an app kill and the fold/unfold remount.
 * Timers store their end timestamp, never a tick count.
 */
import Storage from 'expo-sqlite/kv-store';
import { setsFor, weekOf, type WeightUnit } from '@nokaru/shared';

import type { LastWeight, SessionDraftInput } from './data';
import { FINISHER_MINUTES, SLOT_EXERCISES, WARMUP_MINUTES } from './library';
import { defaultReps, formatWeight, warmupWeight } from './plan';
import type { WorkoutCardio, WorkoutSet } from './schema';

export const DRAFT_KEY = 'gym.draft';

export interface DraftSet {
  setIndex: number;
  warmup: boolean;
  reps: number;
  done: boolean;
}

export interface DraftExercise {
  /** Kept as typed so "92.5" shows exactly as entered (see sanitizeWeightText). */
  weightText: string;
  /** The library swap done instead of the machine, or null/absent for the machine. */
  swapId?: string | null;
  unit: WeightUnit;
  sets: DraftSet[];
}

export interface CardioTimer {
  /** Epoch ms the running countdown ends at, or null when not running. */
  endAt: number | null;
  /** Epoch ms the countdown was started (for "stopped early" minutes). */
  startedAt: number | null;
  /** Minutes credited once marked done; null while not done. */
  doneMinutes: number | null;
}

export interface RestState {
  endAt: number;
  durationMs: number;
  /** Name of what comes next (exercise or finisher), for the panel and notification. */
  nextLabel: string;
}

export interface GymDraft {
  v: 1;
  clientId: string;
  sequenceNo: number;
  localDate: string;
  startedAt: string;
  exercises: Record<string, DraftExercise>;
  warmup: CardioTimer;
  finisher: CardioTimer;
  rest: RestState | null;
  /**
   * The gym the session is at (its clientId or documentId), set when the session starts
   * at a gym (group G). Absent in phase 1 drafts and while no gym is picked.
   */
  gymId?: string | null;
}

const idleTimer = (): CardioTimer => ({ endAt: null, startedAt: null, doneMinutes: null });

export function createDraft(args: {
  clientId: string;
  sequenceNo: number;
  localDate: string;
  now: number;
  last: Record<string, LastWeight>;
}): GymDraft {
  const { planWeek } = weekOf(args.sequenceNo);
  const ex: Record<string, DraftExercise> = {};
  for (const e of SLOT_EXERCISES) {
    const { requiredSets } = setsFor({ planWeek, exercise: e.id, lighterWeek: false });
    const prev = args.last[e.id];
    const sets: DraftSet[] = [];
    if (e.warmupSet) sets.push({ setIndex: 0, warmup: true, reps: defaultReps(e), done: false });
    for (let i = 1; i <= requiredSets; i++) {
      sets.push({ setIndex: i, warmup: false, reps: defaultReps(e), done: false });
    }
    ex[e.id] = {
      weightText: prev ? formatWeight(prev.weight) : '',
      unit: prev?.unit ?? 'lb',
      sets,
    };
  }
  return {
    v: 1,
    clientId: args.clientId,
    sequenceNo: args.sequenceNo,
    localDate: args.localDate,
    startedAt: new Date(args.now).toISOString(),
    exercises: ex,
    warmup: idleTimer(),
    finisher: idleTimer(),
    rest: null,
  };
}

export const MAX_WEIGHT = 2000;

export function parseWeight(text: string): number {
  const n = Number.parseFloat(text.replace(',', '.'));
  // Contract cap: 0-2000.
  return Number.isFinite(n) && n >= 0 ? Math.min(MAX_WEIGHT, n) : 0;
}

/**
 * Clean typed weight so what's shown is exactly what's saved: digits, one
 * decimal point (a comma becomes a point), at most 2 decimals, at most 2000.
 * `capped` is true when the input was cut, so the UI can say so.
 */
export function sanitizeWeightText(raw: string): { text: string; capped: boolean } {
  let text = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  let capped = false;
  const dot = text.indexOf('.');
  if (dot !== -1) {
    const whole = text.slice(0, dot);
    let frac = text.slice(dot + 1).replace(/\./g, '');
    if (frac.length > 2) {
      frac = frac.slice(0, 2);
      capped = true;
    }
    text = `${whole}.${frac}`;
  }
  if (Number.parseFloat(text) > MAX_WEIGHT) return { text: String(MAX_WEIGHT), capped: true };
  return { text, capped };
}

/** Working sets shown but not ticked done. */
export function setsLeft(draft: GymDraft): number {
  let n = 0;
  for (const e of Object.values(draft.exercises)) {
    n += e.sets.filter((s) => !s.warmup && !s.done).length;
  }
  return n;
}

/** Done working sets (warm-up sets don't count). */
export function doneSetCount(draft: GymDraft): number {
  let n = 0;
  for (const e of Object.values(draft.exercises)) n += e.sets.filter((s) => s.done && !s.warmup).length;
  return n;
}

export function toSessionInput(draft: GymDraft, now: number): SessionDraftInput {
  const sets: WorkoutSet[] = [];
  for (const e of SLOT_EXERCISES) {
    const d = draft.exercises[e.id];
    if (!d) continue;
    const weight = parseWeight(d.weightText);
    for (const s of d.sets) {
      sets.push({
        exerciseId: e.id,
        ...(d.swapId ? { swapId: d.swapId } : {}),
        setIndex: s.setIndex,
        warmup: s.warmup,
        weight: s.warmup ? warmupWeight(weight, d.unit) : weight,
        unit: d.unit,
        reps: s.done ? Math.max(0, Math.min(50, Math.round(s.reps))) : null,
        done: s.done,
      });
    }
  }
  const cardio: WorkoutCardio[] = [];
  if (draft.warmup.doneMinutes !== null) {
    cardio.push({ kind: 'warmup', minutes: Math.min(90, draft.warmup.doneMinutes) });
  }
  if (draft.finisher.doneMinutes !== null) {
    cardio.push({ kind: 'finisher', minutes: Math.min(90, draft.finisher.doneMinutes) });
  }
  return {
    clientId: draft.clientId,
    localDate: draft.localDate,
    startedAt: draft.startedAt,
    endedAt: new Date(now).toISOString(),
    sequenceNo: draft.sequenceNo,
    sets: sets.slice(0, 60),
    cardio,
  };
}

export const PLANNED_MINUTES = { warmup: WARMUP_MINUTES, finisher: FINISHER_MINUTES } as const;

// --- persistence -----------------------------------------------------------

export function loadDraft(): GymDraft | null {
  try {
    const raw = Storage.getItemSync(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GymDraft;
    if (!parsed || parsed.v !== 1 || typeof parsed.clientId !== 'string') return null;
    // Shared weekOf throws below 1 or on a non-integer. Drop, never clamp: a clamped
    // number could mis-number the session; the screen starts a fresh draft instead.
    const seq: unknown = parsed.sequenceNo;
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveDraft(draft: GymDraft): void {
  try {
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage failure must never break logging; the in-memory draft still works.
  }
}

export function clearDraft(): void {
  try {
    Storage.removeItemSync(DRAFT_KEY);
  } catch {
    // ignore
  }
}

/** The gym the open session is at, or null when no session is open or it has no gym. */
export function openSessionGymRef(): string | null {
  const gymId = loadDraft()?.gymId;
  return typeof gymId === 'string' && gymId.length > 0 ? gymId : null;
}
