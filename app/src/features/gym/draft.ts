/**
 * The in-progress gym session. Persisted to the SQLite kv-store on every
 * change so it survives an app kill and the fold/unfold remount.
 * Timers store their end timestamp, never a tick count.
 */
import Storage from 'expo-sqlite/kv-store';

import type { LastWeight, SessionDraftInput } from './data';
import {
  defaultReps,
  exercises,
  FINISHER_MINUTES,
  formatWeight,
  setPlan,
  planWeek,
  WARMUP_MINUTES,
  warmupWeight,
  type WeightUnit,
} from './plan';
import type { WorkoutCardio, WorkoutSet } from './schema';

export const DRAFT_KEY = 'gym.draft';

export interface DraftSet {
  setIndex: number;
  warmup: boolean;
  reps: number;
  done: boolean;
}

export interface DraftExercise {
  /** Kept as typed so "92.5" shows exactly as entered. */
  weightText: string;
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
  /** Exercise id + set the user does next, for the notification. */
  nextLabel: string;
  notificationId: string | null;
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
}

const idleTimer = (): CardioTimer => ({ endAt: null, startedAt: null, doneMinutes: null });

export function createDraft(args: {
  clientId: string;
  sequenceNo: number;
  localDate: string;
  now: number;
  last: Record<string, LastWeight>;
}): GymDraft {
  const week = planWeek(args.sequenceNo);
  const ex: Record<string, DraftExercise> = {};
  for (const e of exercises) {
    const plan = setPlan(week, e);
    const prev = args.last[e.id];
    const sets: DraftSet[] = [];
    if (e.warmupSet) sets.push({ setIndex: 0, warmup: true, reps: defaultReps(e), done: false });
    for (let i = 1; i <= plan.base; i++) {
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

export function parseWeight(text: string): number {
  const n = Number.parseFloat(text.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** Working sets shown but not ticked done. */
export function setsLeft(draft: GymDraft): number {
  let n = 0;
  for (const e of Object.values(draft.exercises)) {
    n += e.sets.filter((s) => !s.warmup && !s.done).length;
  }
  return n;
}

export function doneSetCount(draft: GymDraft): number {
  let n = 0;
  for (const e of Object.values(draft.exercises)) n += e.sets.filter((s) => s.done).length;
  return n;
}

/** Minutes credited for a cardio card (planned length if it ran to the end or was ticked). */
export function cardioMinutes(timer: CardioTimer): number | null {
  return timer.doneMinutes;
}

export function toSessionInput(draft: GymDraft, now: number): SessionDraftInput {
  const sets: WorkoutSet[] = [];
  for (const e of exercises) {
    const d = draft.exercises[e.id];
    if (!d) continue;
    const weight = parseWeight(d.weightText);
    for (const s of d.sets) {
      sets.push({
        exerciseId: e.id,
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
    return parsed && parsed.v === 1 && typeof parsed.clientId === 'string' ? parsed : null;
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
