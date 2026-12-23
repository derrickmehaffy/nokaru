/**
 * The phone's plan editor, as data (docs/contracts/training-plans.md §7a, #1002). Pure functions on
 * an `EditorDraft`, plus `saveDraft`, the one write a Save makes. The screens hold a draft and call
 * these; nothing here renders.
 *
 * - **A draft is loaded from the shared schemas' parse** of the row. A row whose stored content
 *   holds anything that parse drops (a newer web's field) isn't offered for editing at all
 *   (`editableDraft` → null): saving `days` whole would otherwise delete what this build can't see.
 * - **Untouched values ride along:** every edit spreads the lift or day it changes, so the fields
 *   v1 doesn't show (a lift's `byWeek`, `repsByWeek`, `lighterLoadPct`, a day's `supersets`, the
 *   plan's `weekSets`) are saved exactly as loaded (§7a).
 * - **Keys** are kept; a new day or lift gets one unique across the plan's day and lift keys.
 * - **Supersets** stay valid: removing a grouped lift takes it out of its group (a group left with
 *   one lift is dropped); a move that would split a group isn't offered (`canMoveLift`).
 * - **A template plan becomes the user's own** on the first save that changes its content
 *   (`PLAN_CONTENT_FIELDS`): `source: 'copy'`, `templateId: null`. `ownPlanNotice` tells the screen
 *   to say so before that save. A name or weekdays edit keeps the label.
 */
import {
  MAX_DAY_LIFTS,
  MAX_PLAN_DAYS,
  MAX_PLAN_WEEKS,
  MAX_SETS,
  MAX_PLANS,
  PLAN_CONTENT_FIELDS,
  PLAN_TEMPLATES,
  TrainingPlanFieldsSchema,
  TrainingPlanInput,
  daySets,
  exerciseLoad,
  isPlanLift,
  type PlanDay,
  type PlanLift,
} from '@nokaru/shared';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { validateInput } from '@/data/inputValidators';
import { emitEnqueued, enqueueInTx } from '@/data/outbox';
import { serverHasTrainingPlans } from '@/features/appConfig/appConfig';
import { TooManyPlans } from './planLibrary';
import { planRowsAll, type TrainingPlanRow } from './trainingPlans';

export interface EditorDraft {
  /** The plan being edited, or null for a new one. */
  clientId: string | null;
  /** The server revision the draft was loaded at (null for a new plan): a newer one means another device changed it. */
  baseRevision: number | null;
  name: string;
  source: 'scratch' | 'template' | 'copy';
  templateId: string | null;
  weeks: number;
  days: PlanDay[];
  weekdays: number[] | null;
  lighterWeeks: number[];
  weekSets: { fromWeek: number; setsDelta: number }[];
  lighterLoadPct: number | null;
  active: boolean;
  /** The content as loaded (`canonContent`), or null for a new plan. */
  loaded: string | null;
}

/** A lift's defaults when added: the progression rule's lines (8–12, training-plans.md §4). */
export const NEW_LIFT = { sets: 3, optionalSets: 0, repMin: 8, repMax: 12, restSec: 90, warmup: false } as const;
const NEW_DAY_MIN = { warmupMin: 5, finisherMin: 0 } as const;

// ---------------------------------------------------------------------------------------------
// Content and its canonical form

type Content = Pick<EditorDraft, 'weeks' | 'days' | 'lighterWeeks' | 'weekSets' | 'lighterLoadPct'>;

/** Sorted keys, with an absent optional the same as null or an empty list (training-plans.md §3). */
function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x === undefined || x === null || (Array.isArray(x) && x.length === 0)) continue;
      out[k] = canon(x);
    }
    return out;
  }
  return v;
}

export function canonContent(c: Content): string {
  const picked: Record<string, unknown> = {};
  for (const f of PLAN_CONTENT_FIELDS) picked[f] = c[f];
  return JSON.stringify(canon(picked));
}

/** Whether the draft's content differs from what was loaded (a new plan: always). */
export const contentChanged = (d: EditorDraft): boolean => d.loaded === null || canonContent(d) !== d.loaded;

/** The editor should say "Editing makes this your own plan" before this save. */
export const ownPlanNotice = (d: EditorDraft): boolean => d.source === 'template' && contentChanged(d);

// ---------------------------------------------------------------------------------------------
// Loading

const PlanContent = TrainingPlanFieldsSchema.pick({ weeks: true, days: true, lighterWeeks: true, weekSets: true, weekdays: true, lighterLoadPct: true });

/**
 * A draft of a stored plan, or null when it can't be edited here: deleted, not yet on the server
 * (no documentId), or stored content this build's schemas don't keep whole.
 */
export function editableDraft(row: TrainingPlanRow): EditorDraft | null {
  if (row.deletedAt !== null || !row.documentId) return null;
  const raw = { weeks: row.weeks, days: row.days, lighterWeeks: row.lighterWeeks, weekSets: row.weekSets, weekdays: row.weekdays ?? null, lighterLoadPct: row.lighterLoadPct ?? null };
  const parsed = PlanContent.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  // Anything the parse dropped (an unknown key) would be lost by a whole-`days` save
  if (JSON.stringify(canon(c)) !== JSON.stringify(canon(raw))) return null;
  if (row.source !== 'scratch' && row.source !== 'template' && row.source !== 'copy') return null;
  const draft: EditorDraft = {
    clientId: row.clientId,
    baseRevision: row.revision,
    name: row.name,
    source: row.source,
    templateId: row.templateId,
    weeks: c.weeks,
    days: c.days,
    weekdays: c.weekdays ?? null,
    lighterWeeks: c.lighterWeeks,
    weekSets: c.weekSets,
    lighterLoadPct: c.lighterLoadPct ?? null,
    active: row.active,
    loaded: null,
  };
  return { ...draft, loaded: canonContent(draft) };
}

/** A new, blank plan: one day, no lifts yet (a day needs one before it saves). */
export function blankDraft(dayName: string): EditorDraft {
  return {
    clientId: null,
    baseRevision: null,
    name: '',
    source: 'scratch',
    templateId: null,
    weeks: 8,
    days: [{ key: 'day-1', name: dayName, lifts: [], ...NEW_DAY_MIN }],
    weekdays: null,
    lighterWeeks: [],
    weekSets: [],
    lighterLoadPct: null,
    active: false,
    loaded: null,
  };
}

/** A new plan from a template's bundled plan: saved as the user's own copy (§7a). */
export function templateDraft(templateId: string): EditorDraft | null {
  const t = PLAN_TEMPLATES.find((x) => x.id === templateId);
  if (!t) return null;
  const p = t.plan;
  return {
    clientId: null,
    baseRevision: null,
    name: p.name,
    source: 'copy',
    templateId: null,
    weeks: p.weeks,
    days: structuredClone(p.days),
    weekdays: p.weekdays ? [...p.weekdays] : null,
    lighterWeeks: [...(p.lighterWeeks ?? [])],
    weekSets: structuredClone(p.weekSets ?? []),
    lighterLoadPct: p.lighterLoadPct ?? null,
    active: false,
    loaded: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Keys

function allKeys(d: EditorDraft): Set<string> {
  const s = new Set<string>();
  for (const day of d.days) {
    s.add(day.key);
    for (const l of day.lifts) s.add(l.key);
  }
  return s;
}

/** `${prefix}-n` with the smallest n not taken by any day or lift key in the plan. */
export function newKey(d: EditorDraft, prefix: 'day' | 'lift'): string {
  const taken = allKeys(d);
  for (let n = 1; ; n += 1) {
    const k = `${prefix}-${n}`;
    if (!taken.has(k)) return k;
  }
}

// ---------------------------------------------------------------------------------------------
// Plan-level edits

const clampInt = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

export const setName = (d: EditorDraft, name: string): EditorDraft => ({ ...d, name });

/**
 * The fewest weeks the plan can have here: a lift's week-by-week reps must start within the plan
 * (`planIssues`), and v1 doesn't edit them (QA 2 on #1174), so weeks stop at the latest one.
 */
export function minWeeks(d: Pick<EditorDraft, 'days'>): number {
  let w = 1;
  for (const day of d.days) for (const l of day.lifts) for (const r of l.repsByWeek ?? []) w = Math.max(w, r.fromWeek);
  return w;
}

/** Weeks from `minWeeks` to 24; lighter weeks past the new end are dropped (they'd be refused). */
export function setWeeks(d: EditorDraft, weeks: number): EditorDraft {
  const w = clampInt(weeks, minWeeks(d), MAX_PLAN_WEEKS);
  return { ...d, weeks: w, lighterWeeks: d.lighterWeeks.filter((x) => x <= w) };
}

export function toggleLighterWeek(d: EditorDraft, week: number): EditorDraft {
  if (!Number.isInteger(week) || week < 1 || week > d.weeks) return d;
  const has = d.lighterWeeks.includes(week);
  return { ...d, lighterWeeks: has ? d.lighterWeeks.filter((x) => x !== week) : [...d.lighterWeeks, week].sort((a, b) => a - b) };
}

/** The plan's lighter-week load, 50–95, or null (sets-only lighter weeks). */
export const setLighterLoadPct = (d: EditorDraft, pct: number | null): EditorDraft => ({ ...d, lighterLoadPct: pct === null ? null : clampInt(pct, 50, 95) });

/** A day's suggested weekday (0 = Sunday … 6), or null for none: clearing one clears them all (the list is one per day or null). */
export function setWeekday(d: EditorDraft, dayKey: string, weekday: number | null): EditorDraft {
  const i = d.days.findIndex((x) => x.key === dayKey);
  if (i < 0) return d;
  if (weekday === null) return { ...d, weekdays: null };
  const base = d.weekdays ?? d.days.map((_, j) => j % 7);
  return { ...d, weekdays: base.map((w, j) => (j === i ? clampInt(weekday, 0, 6) : w)) };
}

// ---------------------------------------------------------------------------------------------
// Days

export function addDay(d: EditorDraft, name: string): EditorDraft {
  if (d.days.length >= MAX_PLAN_DAYS) return d;
  const day: PlanDay = { key: newKey(d, 'day'), name, lifts: [], ...NEW_DAY_MIN };
  const weekdays = d.weekdays ? [...d.weekdays, [0, 1, 2, 3, 4, 5, 6].find((w) => !d.weekdays!.includes(w)) ?? 0] : null;
  return { ...d, days: [...d.days, day], weekdays };
}

export function removeDay(d: EditorDraft, dayKey: string): EditorDraft {
  const i = d.days.findIndex((x) => x.key === dayKey);
  if (i < 0 || d.days.length <= 1) return d;
  return { ...d, days: d.days.filter((_, j) => j !== i), weekdays: d.weekdays ? d.weekdays.filter((_, j) => j !== i) : null };
}

const moved = <T>(list: readonly T[], i: number, dir: -1 | 1): T[] => {
  const out = [...list];
  [out[i], out[i + dir]] = [out[i + dir], out[i]];
  return out;
};

export function moveDay(d: EditorDraft, dayKey: string, dir: -1 | 1): EditorDraft {
  const i = d.days.findIndex((x) => x.key === dayKey);
  if (i < 0 || i + dir < 0 || i + dir >= d.days.length) return d;
  return { ...d, days: moved(d.days, i, dir), weekdays: d.weekdays ? moved(d.weekdays, i, dir) : null };
}

type DayFields = Partial<Pick<PlanDay, 'name' | 'warmupMin' | 'finisherMin'>>;

export function setDayFields(d: EditorDraft, dayKey: string, patch: DayFields): EditorDraft {
  return mapDay(d, dayKey, (day) => ({
    ...day,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.warmupMin !== undefined ? { warmupMin: clampInt(patch.warmupMin, 0, 30) } : {}),
    ...(patch.finisherMin !== undefined ? { finisherMin: clampInt(patch.finisherMin, 0, 60) } : {}),
  }));
}

function mapDay(d: EditorDraft, dayKey: string, f: (day: PlanDay) => PlanDay): EditorDraft {
  if (!d.days.some((x) => x.key === dayKey)) return d;
  return { ...d, days: d.days.map((day) => (day.key === dayKey ? f(day) : day)) };
}

/** The most sets the day holds in any week, warm-ups included: the day cap's count (max `MAX_SETS`). */
export function dayMostSets(d: Pick<EditorDraft, 'weeks' | 'weekSets' | 'lighterWeeks'>, day: Pick<PlanDay, 'lifts'>): { sets: number; week: number } {
  let best = { sets: 0, week: 1 };
  for (let week = 1; week <= d.weeks; week += 1) {
    const sets = daySets(d, day, week);
    if (sets > best.sets) best = { sets, week };
  }
  return best;
}

export const dayOverCap = (d: EditorDraft, day: PlanDay): boolean => dayMostSets(d, day).sets > MAX_SETS;

// ---------------------------------------------------------------------------------------------
// Lifts

/** Lifts the picker may offer for a day: plan lifts not already in it. */
export const canAddLift = (d: EditorDraft, dayKey: string, exerciseId: string): boolean => {
  const day = d.days.find((x) => x.key === dayKey);
  return !!day && day.lifts.length < MAX_DAY_LIFTS && isPlanLift(exerciseId) && !day.lifts.some((l) => l.exerciseId === exerciseId);
};

export function addLift(d: EditorDraft, dayKey: string, exerciseId: string): EditorDraft {
  if (!canAddLift(d, dayKey, exerciseId)) return d;
  const lift: PlanLift = {
    key: newKey(d, 'lift'),
    exerciseId,
    ...NEW_LIFT,
    // Body weight and assisted lifts progress by reps; loaded ones by weight then reps
    progression: exerciseLoad(exerciseId) === 'external' ? 'double' : 'reps',
    startWeight: null,
    note: null,
  };
  return mapDay(d, dayKey, (day) => ({ ...day, lifts: [...day.lifts, lift] }));
}

export function removeLift(d: EditorDraft, dayKey: string, liftKey: string): EditorDraft {
  return mapDay(d, dayKey, (day) => {
    if (!day.lifts.some((l) => l.key === liftKey)) return day;
    const out: PlanDay = { ...day, lifts: day.lifts.filter((l) => l.key !== liftKey) };
    if (day.supersets) {
      out.supersets = day.supersets
        .map((g) => (g.keys.includes(liftKey) ? { ...g, keys: g.keys.filter((k) => k !== liftKey) } : g))
        .filter((g) => g.keys.length >= 2);
    }
    return out;
  });
}

/** Whether moving the lift one place keeps every superset adjacent and in order. */
export function canMoveLift(d: EditorDraft, dayKey: string, liftKey: string, dir: -1 | 1): boolean {
  const day = d.days.find((x) => x.key === dayKey);
  if (!day) return false;
  const i = day.lifts.findIndex((l) => l.key === liftKey);
  if (i < 0 || i + dir < 0 || i + dir >= day.lifts.length) return false;
  const groups = day.supersets ?? [];
  if (groups.length === 0) return true;
  const lifts = moved(day.lifts, i, dir);
  const at = new Map(lifts.map((l, j) => [l.key, j]));
  return groups.every((g) => g.keys.every((k, n) => at.get(k) === at.get(g.keys[0])! + n));
}

export function moveLift(d: EditorDraft, dayKey: string, liftKey: string, dir: -1 | 1): EditorDraft {
  if (!canMoveLift(d, dayKey, liftKey, dir)) return d;
  return mapDay(d, dayKey, (day) => ({ ...day, lifts: moved(day.lifts, day.lifts.findIndex((l) => l.key === liftKey), dir) }));
}

export type LiftFields = Partial<Pick<PlanLift, 'sets' | 'optionalSets' | 'repMin' | 'repMax' | 'restSec' | 'warmup' | 'progression' | 'startWeight' | 'note'>>;

/** Sets a lift's fields (v1's: no per-week values). Numbers are clamped to the schema's ranges; an empty note is null. */
export function setLiftFields(d: EditorDraft, dayKey: string, liftKey: string, patch: LiftFields): EditorDraft {
  return mapDay(d, dayKey, (day) => ({
    ...day,
    lifts: day.lifts.map((l) => {
      if (l.key !== liftKey) return l;
      const next: PlanLift = { ...l };
      if (patch.sets !== undefined) next.sets = clampInt(patch.sets, 1, 10);
      if (patch.optionalSets !== undefined) next.optionalSets = clampInt(patch.optionalSets, 0, 3);
      if (patch.repMin !== undefined) next.repMin = clampInt(patch.repMin, 1, 50);
      if (patch.repMax !== undefined) next.repMax = clampInt(patch.repMax, 1, 50);
      if (patch.restSec !== undefined) next.restSec = clampInt(patch.restSec, 15, 600);
      if (patch.warmup !== undefined) next.warmup = patch.warmup;
      if (patch.progression !== undefined) next.progression = patch.progression;
      if (patch.startWeight !== undefined) next.startWeight = patch.startWeight;
      if (patch.note !== undefined) next.note = patch.note === null || patch.note.trim() === '' ? null : patch.note;
      return next;
    }),
  }));
}

/** The lift has week-by-week values v1 doesn't edit: the screen says its base sets or reps may not apply every week. */
export const hasWeekValues = (lift: PlanLift): boolean => (lift.byWeek?.length ?? 0) > 0 || (lift.repsByWeek?.length ?? 0) > 0 || lift.lighterLoadPct != null;

// ---------------------------------------------------------------------------------------------
// Checking and saving

export interface DraftIssue {
  /** Where: the plan, a day, or a lift in a day. */
  dayKey?: string;
  liftKey?: string;
  /** The field the issue is on (the last string in its path), or null for the whole day or plan. */
  field: string | null;
  message: string;
}

/** The fields a save sends for the whole plan (a create's body, or the merged plan a PUT makes). */
function wholePlan(d: EditorDraft, own: boolean) {
  return {
    name: d.name.trim(),
    source: own ? ('copy' as const) : d.source,
    templateId: own ? null : d.templateId,
    weeks: d.weeks,
    days: d.days,
    weekdays: d.weekdays,
    lighterWeeks: d.lighterWeeks,
    weekSets: d.weekSets,
    lighterLoadPct: d.lighterLoadPct,
    active: d.active,
  };
}

const CHECK_ID = '00000000-0000-4000-8000-000000000000';

/** The shared whole-plan check (`TrainingPlanInput`, `planIssues` included) on what Save would store, mapped to days and lifts by key. Values never appear. */
export function draftIssues(d: EditorDraft): DraftIssue[] {
  // The clientId is never edited (and a create's is minted at save): check the plan with a fixed one
  const res = TrainingPlanInput.safeParse({ clientId: CHECK_ID, ...wholePlan(d, ownPlanNotice(d)) });
  if (res.success) return [];
  return res.error.issues.map((issue) => {
    const path = issue.path;
    const out: DraftIssue = { field: null, message: issue.message };
    if (path[0] === 'days' && typeof path[1] === 'number') {
      const day = d.days[path[1]];
      out.dayKey = day?.key;
      if (path[2] === 'lifts' && typeof path[3] === 'number') out.liftKey = day?.lifts[path[3]]?.key;
    }
    const last = [...path].reverse().find((p): p is string => typeof p === 'string');
    out.field = last ?? null;
    return out;
  });
}

export class PlanChangedElsewhere extends Error {}

/**
 * Saves the draft as one write: a create, or one update carrying the plan's fields (`days` whole).
 * A template plan whose content changed goes as the user's own copy. Throws TooManyPlans at
 * MAX_PLANS, PlanChangedElsewhere when the stored revision moved past the draft's, and
 * ApiError('invalid') when the check refuses it. Returns the plan's clientId.
 */
export function saveDraft(db: Db, d: EditorDraft): string {
  if (!serverHasTrainingPlans()) throw new ApiError('invalid', { message: 'Training plans are off' });
  const issues = draftIssues(d);
  if (issues.length > 0) throw new ApiError('invalid', { message: 'Invalid training plan', issues });
  const own = ownPlanNotice(d);
  const plan = wholePlan(d, own);
  if (d.clientId === null) {
    if (planRowsAll(db).length >= MAX_PLANS) throw new TooManyPlans();
    const clientId = newClientId();
    const payload = { ...plan, revision: 1 as const };
    const bad = validateInput('training_plans', { ...payload, clientId }, 'create');
    if (bad && bad.length > 0) throw new ApiError('invalid', { message: 'Invalid training_plans create', issues: bad });
    db.transaction((tx) => enqueueInTx(tx as unknown as Db, { entity: 'training_plans', clientId, op: 'create', payload }));
    emitEnqueued();
    return clientId;
  }
  const row = planRowsAll(db).find((r) => r.clientId === d.clientId);
  if (!row) throw new ApiError('invalid', { message: 'Plan not found' });
  if (d.baseRevision !== null && row.revision > d.baseRevision) throw new PlanChangedElsewhere();
  // Only what changed; content goes together so the server's merged check sees one plan
  const payload: Record<string, unknown> = {};
  if (plan.name !== row.name) payload.name = plan.name;
  if (JSON.stringify(plan.weekdays) !== JSON.stringify(row.weekdays ?? null)) payload.weekdays = plan.weekdays;
  if (contentChanged(d)) {
    payload.weeks = plan.weeks;
    payload.days = plan.days;
    payload.lighterWeeks = plan.lighterWeeks;
    payload.weekSets = plan.weekSets;
    payload.lighterLoadPct = plan.lighterLoadPct;
  }
  if (own) {
    payload.source = 'copy';
    payload.templateId = null;
  }
  if (Object.keys(payload).length === 0) return d.clientId;
  const bad = validateInput('training_plans', payload, 'update');
  if (bad && bad.length > 0) throw new ApiError('invalid', { message: 'Invalid training_plans update', issues: bad });
  db.transaction((tx) => enqueueInTx(tx as unknown as Db, { entity: 'training_plans', clientId: d.clientId!, op: 'update', payload }));
  emitEnqueued();
  return d.clientId;
}
